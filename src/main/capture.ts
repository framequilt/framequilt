import { execFile } from 'node:child_process';
import { constants, rmSync } from 'node:fs';
import { access, mkdtemp, open, realpath, stat, type FileHandle } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { assetLimits, sniffFormat } from '../shared/image-bytes';
import type { Capture, CaptureRefusal, CaptureSource } from '../shared/ipc';

const captureLimitMs = 10_000;

/** How a tool ended: well, over the time limit, not there to be run, or in any other way. */
export type ToolRun = { end: 'done' | 'late' | 'missing' | 'failed'; output: Uint8Array<ArrayBuffer>; errors: string };

/** What a capture takes from the system. */
export type CaptureSystem = {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  findAdb: () => Promise<string | null>;
  run: (path: string, args: readonly string[], env: NodeJS.ProcessEnv, limitMs: number, cwd?: string) => Promise<ToolRun>;
};

/** Runs a program without a shell, and ends it at the time limit or when it prints more than the largest file the app takes. */
// shortcut: programs that the tool starts itself run on, as `execFile` makes no process group and one could hold the adb server; use `spawn` with a group if users wrap adb in scripts that hang.
export const run: CaptureSystem['run'] = (path, args, env, limitMs, cwd) =>
  new Promise((resolve) => {
    const child = execFile(
      path,
      args,
      { env, cwd, encoding: 'buffer', timeout: limitMs, maxBuffer: assetLimits.fileBytes, killSignal: 'SIGKILL', windowsHide: true },
      (error, output, errors) => {
        process.off('exit', stop);
        const end = !error ? 'done' : error.code === 'ENOENT' ? 'missing' : error.killed && typeof error.code !== 'string' ? 'late' : 'failed';
        // Copied, as a small output is a view into memory it shares with other data.
        resolve({ end, output: new Uint8Array(output), errors: errors.toString() });
      },
    );
    const stop = (): void => {
      child.kill('SIGKILL');
    };
    // The app can quit while the tool waits for a device. First, so that a tool never writes into a folder that is being removed.
    process.prependOnceListener('exit', stop);
  });

/** True for a regular file, or a link to one, that this user may run; Windows tells no difference between files here. */
export const isProgram = async (path: string): Promise<boolean> => {
  try {
    await access(path, constants.X_OK);
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};

/** The first program among the places where the Android platform tools are usually installed. */
export const findAdb = async (env = process.env, platform = process.platform, home = homedir(), isProgramAt = isProgram): Promise<string | null> => {
  const sdk = platform === 'darwin' ? join(home, 'Library', 'Android', 'sdk') : platform === 'win32' ? join(env['LOCALAPPDATA'] ?? '', 'Android', 'Sdk') : join(home, 'Android', 'Sdk');
  const folders = [
    ...[env['ANDROID_HOME'], env['ANDROID_SDK_ROOT'], sdk].map((folder) => folder && join(folder, 'platform-tools')),
    // An app started from the Finder has a PATH without these.
    ...(platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : []),
    ...(env['PATH'] ?? '').split(delimiter),
  ];
  for (const folder of folders) {
    // Anything else would depend on the folder the app was started in.
    if (!folder || !isAbsolute(folder)) continue;
    const path = join(folder, platform === 'win32' ? 'adb.exe' : 'adb');
    if (await isProgramAt(path)) return path;
  }
  return null;
};

const realSystem: CaptureSystem = { platform: process.platform, env: process.env, findAdb, run };

// The words of xcrun, simctl and adb, which none of them translates.
const reasons: [RegExp, CaptureRefusal][] = [
  [/unable to find utility|invalid active developer path|no developer tools were found/i, 'no-tool'],
  [/no devices are booted|no devices\/emulators found|device offline|device still connecting/i, 'no-device'],
  [/more than one device/i, 'several-devices'],
  [/device unauthorized|device still authorizing/i, 'not-allowed'],
];

const refusalOf = ({ end, errors }: ToolRun): CaptureRefusal | null => {
  if (end === 'done') return null;
  if (end === 'missing') return 'no-tool';
  if (end === 'late') return 'too-slow';
  return reasons.find(([words]) => words.test(errors))?.[1] ?? 'failed';
};

const picture = (bytes: Uint8Array<ArrayBuffer> | null): Capture =>
  bytes && sniffFormat(bytes) === 'png' ? { png: bytes } : { refused: 'failed' };

// Null for a link, for anything else that is no regular file, and for a file over the size cap, which is not read.
const readPicture = async (path: string): Promise<Uint8Array<ArrayBuffer> | null> => {
  let handle: FileHandle | undefined;
  try {
    // Windows has neither flag, and a missing one counts as 0.
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const file = await handle.stat();
    if (!file.isFile() || file.size > assetLimits.fileBytes) return null;
    const bytes = new Uint8Array(file.size);
    const { bytesRead } = await handle.read(bytes, 0, file.size, 0);
    return bytesRead === file.size ? bytes : null;
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
};

// Gives `work` a folder that only this user can open, and removes it however the work ends.
const inPrivateFolder = async <T>(work: (folder: string) => Promise<T>): Promise<T> => {
  const folder = await mkdtemp(join(await realpath(tmpdir()), 'framequilt-capture-'));
  const remove = (): void => {
    rmSync(folder, { recursive: true, force: true });
  };
  process.once('exit', remove);
  try {
    return await work(folder);
  } finally {
    process.off('exit', remove);
    remove();
  }
};

const pngSignature = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
const warningBytes = 4096;

// A device with several displays prints a warning, which adb puts before the picture. Null for an output over the size cap.
const withoutWarning = (output: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> | null => {
  if (output.length > assetLimits.fileBytes) return null;
  const at = Buffer.from(output.buffer, output.byteOffset, Math.min(output.length, warningBytes)).indexOf(pngSignature);
  return at > 0 ? output.slice(at) : output;
};

const countBooted = (list: Uint8Array): number | null => {
  try {
    const { devices } = JSON.parse(Buffer.from(list).toString()) as { devices: Record<string, { state: string }[]> };
    return Object.values(devices).flat().filter(({ state }) => state === 'Booted').length;
  } catch {
    return null;
  }
};

const fromSimulator = async ({ platform, run }: CaptureSystem): Promise<Capture> => {
  if (platform !== 'darwin') return { refused: 'no-tool' };
  const deadline = performance.now() + captureLimitMs;
  const simctl = (args: string[], cwd?: string): Promise<ToolRun> =>
    // `execFile` takes whole milliseconds only, and 0 stands for no limit.
    run('/usr/bin/xcrun', ['simctl', ...args], {}, Math.max(1, Math.ceil(deadline - performance.now())), cwd);
  // With several simulators booted, `booted` stands for any one of them, without an error.
  const listed = await simctl(['list', '-j', 'devices', 'booted']);
  const refused = refusalOf(listed);
  if (refused) return { refused };
  const booted = countBooted(listed.output);
  if (booted === null) return { refused: 'failed' };
  if (booted !== 1) return { refused: booted === 0 ? 'no-device' : 'several-devices' };
  return inPrivateFolder(async (folder) => {
    const file = join(folder, 'picture.png');
    // Never `-`: the help says it stands for the standard output, but simctl of Xcode 27.3 writes a file of that name into its working folder.
    const taken = await simctl(['io', 'booted', 'screenshot', '--type=png', file], folder);
    const refused = refusalOf(taken);
    return refused ? { refused } : picture(await readPicture(file));
  });
};

const fromAndroid = async ({ env, findAdb, run }: CaptureSystem): Promise<Capture> => {
  const adb = await findAdb();
  if (adb === null) return { refused: 'no-tool' };
  // adb may start its server, which keeps the key that devices know this computer by in HOME and its log in TMPDIR.
  const { HOME, TMPDIR } = env;
  const taken = await run(adb, ['exec-out', 'screencap', '-p'], { HOME, TMPDIR }, captureLimitMs);
  const refused = refusalOf(taken);
  return refused ? { refused } : picture(withoutWarning(taken.output));
};

const running = new Map<CaptureSource, Promise<Capture>>();

/** Takes one screenshot with the tool of `source`, or says why not. A request while one of the same source runs gets the answer of that one. */
export const capture = (source: CaptureSource, system = realSystem): Promise<Capture> => {
  const current = running.get(source);
  if (current) return current;
  const taken = (source === 'simulator' ? fromSimulator(system) : fromAndroid(system)).finally(() => {
    running.delete(source);
  });
  running.set(source, taken);
  return taken;
};
