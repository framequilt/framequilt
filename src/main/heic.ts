import { execFile, execFileSync, type ChildProcess } from 'node:child_process';
import { lstatSync, readdirSync, realpathSync, rmSync, unlinkSync } from 'node:fs';
import { mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { assetLimits, fitsPixelCap, heifIsWhole, imageSize, sniffFormat } from '../shared/image-bytes';
import type { HeicPicture, HeicRefusal } from '../shared/ipc';
import { exifOrientation, withoutMetadata } from './png';

type Files = { source: string; check: string; small: string; picture: string };

/** A program that decodes `source` into the PNG `picture`; `steps` gives the arguments of each run when the one before has ended well. */
export type HeicTool = { path: string; steps: (files: Files) => Iterable<string[]> | AsyncIterable<string[]>; limitMs: number };

const conversionLimitMs = 30_000;
const sRgbProfile = '/System/Library/ColorSync/Profiles/sRGB Profile.icc';

// What makes a picture of each EXIF orientation upright.
// shortcut: sips of macOS 27.3 carries out the last of these first; 5 and 7 come out upside down on a version that starts with the first.
const upright: Partial<Record<number, string[]>> = {
  2: ['-f', 'horizontal'],
  3: ['-r', '180'],
  4: ['-f', 'vertical'],
  5: ['-f', 'horizontal', '-r', '90'],
  6: ['-r', '90'],
  7: ['-f', 'horizontal', '-r', '270'],
  8: ['-r', '270'],
};

/** The image tool that ships with macOS; other systems have none the app can count on. */
export const systemTool: HeicTool | null =
  process.platform === 'darwin'
    ? {
        path: '/usr/bin/sips',
        steps: async function* ({ source, check, small, picture }) {
          // Where sips draws the picture, for a colour match, a turn or a BMP of a turned one, damaged data comes out black and it reports
          // success. A PNG of the pixels as they lie fails instead.
          // shortcut: seen on macOS 26 and 27; on a version that reports success here, only files that were cut are still refused.
          // shortcut: damaged data that still decodes gives a wrong picture, as the format has no checksum; a false stated size does too, though
          // the size inside the video stream could tell. Compare the two if users report stretched or cropped pictures.
          yield ['-s', 'format', 'png', source, '--out', check];
          // sips leaves the pixels as they lie and prints no orientation, but writes it into a PNG; one pixel is enough for that.
          yield ['-s', 'format', 'png', '-z', '1', '1', source, '--out', small];
          const pixel = await readFile(small).catch(() => null);
          if (pixel) yield ['-s', 'format', 'png', '-m', sRgbProfile, ...(upright[exifOrientation(pixel)] ?? []), source, '--out', picture];
        },
        // The three runs of a picture of noise at the pixel cap take about 10 s together, 17 s with ten bits a channel.
        limitMs: conversionLimitMs,
      }
    : null;

// sips writes under a hidden name in the user's own temporary folder and renames the file at the end; ended early or failing, it leaves it.
// shortcut: the name ends in four characters on macOS 26 and six on 27; look again when the tests find such a file left on another version.
const hiddenName = /^\.[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}-(?:\w{4}|\w{6})$/;

// `path` must come from the tool's own process. Everything but a plain file of this user, made since the run began, stays.
const removeHidden = (path: string, since: number): void => {
  if (!hiddenName.test(basename(path))) return;
  try {
    const file = lstatSync(path);
    if (file.isFile() && file.uid === process.getuid?.() && file.birthtimeMs >= since) unlinkSync(path);
  } catch {
    // The file then stays until macOS clears the folder.
  }
};

const stop = (child: ChildProcess, since: number): void => {
  if (process.platform === 'darwin' && child.pid !== undefined && child.exitCode === null) {
    // Held still first, so it opens no other file after the list is made.
    child.kill('SIGSTOP');
    try {
      const open = execFileSync('/usr/sbin/lsof', ['-a', '-p', String(child.pid), '-d', '0-255', '-F', 'n'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] });
      for (const [, path = ''] of open.matchAll(/^n(\/private\/var\/folders\/[^/\n]+\/[^/\n]+\/T\/[^/\n]+)$/gm)) removeHidden(path, since);
    } catch {
      // The file then stays until macOS clears the folder.
    }
  }
  child.kill('SIGKILL');
};

// When it cannot write the picture, sips names the file in its error, without the dot before the name and the random end. The words around
// the path may differ between versions.
const removeFailed = (errors: string, since: number): void => {
  const [, folder, name] = /(\/var\/folders\/[^/\n]+\/[^/\n]+\/T)\/\.?([0-9A-F-]{36})/.exec(errors) ?? [];
  if (process.platform !== 'darwin' || folder === undefined || name === undefined) return;
  try {
    for (const file of readdirSync(folder)) if (file.startsWith(`.${name}-`)) removeHidden(join(folder, file), since);
  } catch {
    // The file then stays until macOS clears the folder.
  }
};

const folderStart = 'framequilt-heic-';
const folderName = /^framequilt-heic-[0-9A-Za-z]{6}$/;
// Age at which a conversion folder can be no other running app's: twice the time limit of a conversion.
const staleFolderMs = 2 * conversionLimitMs;
// The name of the folder of the conversion that runs now. Not its path: Windows can give one folder a long and a short path.
let current: string | null = null;

/** Removes the conversion folders, with the photos in them, that the app left in the temporary folder when it was ended by force. */
export const removeStaleFolders = (): void => {
  try {
    const temp = realpathSync(tmpdir());
    for (const name of readdirSync(temp)) if (folderName.test(name)) removeStale(join(temp, name));
  } catch {
    // Without a readable temporary folder there is nothing to remove.
  }
};

/** Removes them now and once more. The tool of an app ended by force right before runs on, and its last change to the folder starts the age again. */
export const removeStaleFoldersTwice = (): void => {
  removeStaleFolders();
  setTimeout(removeStaleFolders, staleFolderMs + conversionLimitMs + 1000).unref();
};

const removeStale = (path: string): void => {
  if (basename(path) === current) return;
  try {
    const folder = lstatSync(path);
    // Windows gives every file the user number 0 and the app none; the temporary folder there belongs to the user.
    if (folder.isDirectory() && folder.uid === (process.getuid?.() ?? 0) && folder.mtimeMs < Date.now() - staleFolderMs) rmSync(path, { recursive: true, force: true });
  } catch {
    // The next start tries again.
  }
};

const convert = async (bytes: Uint8Array<ArrayBuffer>, { path, steps, limitMs }: HeicTool): Promise<HeicPicture> => {
  // Made with access for this user only.
  const folder = await mkdtemp(join(await realpath(tmpdir()), folderStart));
  current = basename(folder);
  const since = Date.now();
  let child: ChildProcess | undefined;
  const clean = (): void => {
    if (child) stop(child, since);
    rmSync(folder, { recursive: true, force: true });
  };
  // The app can quit while the tool runs.
  process.once('exit', clean);
  try {
    const files = { source: join(folder, 'source'), check: join(folder, 'check'), small: join(folder, 'small'), picture: join(folder, 'picture') };
    await writeFile(files.source, bytes, { mode: 0o600 });
    const deadline = performance.now() + limitMs;
    for await (const args of steps(files)) {
      const refused = await new Promise<HeicRefusal | null>((resolve) => {
        let late = false;
        const running = execFile(path, args, { env: {}, killSignal: 'SIGKILL' }, (error, _output, errors) => {
          clearTimeout(timer);
          child = undefined;
          if (error) removeFailed(errors, since);
          resolve(late ? 'too-slow' : error?.code === 'ENOENT' ? 'no-decoder' : error ? 'unreadable' : null);
        });
        child = running;
        const timer = setTimeout(() => {
          late = true;
          stop(running, since);
        }, deadline - performance.now());
      });
      if (refused) return { refused };
    }
    const written = await stat(files.picture).catch(() => null);
    if (!written) return { refused: 'unreadable' };
    if (written.size > assetLimits.fileBytes) return { refused: 'png-too-large' };
    const png = withoutMetadata(await readFile(files.picture));
    const size = png && imageSize(png, 'png');
    if (!size) return { refused: 'unreadable' };
    return fitsPixelCap(size) ? { png } : { refused: 'too-many-pixels' };
  } finally {
    process.off('exit', clean);
    clean();
    current = null;
  }
};

let queue: Promise<unknown> = Promise.resolve();

/** Decodes a HEIC or HEIF file into a PNG, one at a time, or says why not. The bytes decide what the file is; its name never reaches main. */
export const decodeHeic = async (bytes: Uint8Array<ArrayBuffer>, tool = systemTool): Promise<HeicPicture> => {
  if (bytes.byteLength > assetLimits.fileBytes) return { refused: 'file-too-large' };
  const size = sniffFormat(bytes) === 'heic' ? imageSize(bytes, 'heic') : null;
  if (!size || size.width === 0 || size.height === 0) return { refused: 'unreadable' };
  if (!fitsPixelCap(size)) return { refused: 'too-many-pixels' };
  // A decoder can draw a cut file black and report success.
  if (!heifIsWhole(bytes)) return { refused: 'unreadable' };
  if (!tool) return { refused: 'no-decoder' };
  const turn = queue.then(() => convert(bytes, tool));
  // The queue must not hold the answer: a PNG kept alive here stays in memory until the next file.
  queue = turn.then(
    () => undefined,
    () => undefined,
  );
  return turn;
};
