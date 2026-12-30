import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeHeic, heicWaiting, removeStaleFolders, removeStaleFoldersTwice, systemTool, type HeicTool } from '../../../src/main/heic';
import { encodePng } from '../../../src/main/png';
import { assetLimits, imageSize, sniffFormat } from '../../../src/shared/image-bytes';
import type { HeicPicture } from '../../../src/shared/ipc';

const onMac = process.platform === 'darwin';
const fixture = (name: string): Uint8Array<ArrayBuffer> => new Uint8Array(readFileSync(join(import.meta.dirname, '../../fixtures/heic', `${name}.heic`)));
const quarters = fixture('quarters');
const orientations = [1, 2, 3, 4, 5, 6, 7, 8].map((orientation) => fixture(`orientation-${String(orientation)}`));

// The stated size sits eight bytes after the name of its box.
const withStatedSize = (width: number, height: number): Uint8Array<ArrayBuffer> => {
  const bytes = Buffer.from(quarters);
  const at = bytes.indexOf('ispe') + 8;
  bytes.writeUInt32BE(width, at);
  bytes.writeUInt32BE(height, at + 4);
  return new Uint8Array(bytes);
};
// The picture data comes last in the file.
const pictureData = (file: Uint8Array): number => Buffer.from(file).indexOf('mdat') + 4;
const answer = (picture: HeicPicture): string => {
  if ('refused' in picture) return picture.refused;
  const size = imageSize(picture.png, 'png');
  return `${String(sniffFormat(picture.png))} ${String(size?.width)}x${String(size?.height)}`;
};

let folder = '';
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'framequilt-heic-test-')));
  vi.stubEnv('TMPDIR', folder);
  vi.stubEnv('TEMP', folder);
  vi.stubEnv('TMP', folder);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(folder, { recursive: true, force: true });
});

// Runs a script in place of the system's tool; it gets the source and the picture to write as its arguments.
const scripted = (script: string, limitMs = 20_000): HeicTool => ({ path: process.execPath, steps: ({ source, picture }) => [['-e', script, source, picture]], limitMs });
const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// The tool writes under a hidden name in the user's own temporary folder, whatever TMPDIR says. Resolves once none is new; other programs
// write such files too, but only for a moment.
const userTemp = onMac ? execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim().replace(/\/$/, '') : '';
const hiddenFiles = (): string[] =>
  onMac ? readdirSync(userTemp).filter((name) => /^\.[0-9A-F-]{36}-/.test(name)) : [];
const noneNewSince = (before: string[]): Promise<void> =>
  vi.waitFor(() => {
    expect(hiddenFiles().filter((name) => !before.includes(name))).toEqual([]);
  });

describe('decodeHeic with the decoder of the system, where only macOS has one', () => {
  it.each([
    ['a still picture', 'quarters', 'png 120x80'],
    ['a picture with transparency', 'transparent', 'png 120x80'],
    ['a wide-gamut picture', 'display-p3', 'png 120x80'],
    ['a picture with ten bits a channel', 'ten-bit', 'png 120x80'],
    ['a sequence, as its first picture', 'sequence', 'png 120x80'],
    ['a picture to be flipped', 'orientation-2', 'png 120x80'],
    ['a picture to be turned', 'orientation-6', 'png 80x120'],
    ['a picture to be turned and flipped', 'orientation-7', 'png 80x120'],
  ])('turns %s into a PNG and leaves no file behind', async (_name, file, expected) => {
    expect(answer(await decodeHeic(fixture(file)))).toBe(onMac ? expected : 'no-decoder');
    expect(readdirSync(folder)).toEqual([]);
  });

  it('gives eight bits a channel, marked as sRGB, for a wide-gamut picture of ten bits', async () => {
    const picture = await decodeHeic(fixture('ten-bit'));
    if (!onMac) {
      expect(picture).toEqual({ refused: 'no-decoder' });
      return;
    }
    if ('refused' in picture) throw new Error(picture.refused);
    // The bit depth follows the size in the header.
    expect(picture.png[24]).toBe(8);
    expect(Buffer.from(picture.png).includes('sRGB')).toBe(true);
    expect(Buffer.from(picture.png).includes('iCCP')).toBe(false);
  });

  it('gives the same bytes for the same file', async () => {
    const turned = fixture('orientation-7');
    expect(await decodeHeic(turned)).toEqual(await decodeHeic(turned));
  });

  it('leaves the position, the date, the device, the owner and every other note of the file out of the PNG', async () => {
    const file = fixture('personal');
    // The last one is the field that points to the position in EXIF data.
    const notes = ['Example Phone 7', 'Pat Example', '2020:02:03', '<x:xmpmeta', '\x88\x25\x00\x04\x00\x00\x00\x01'];
    expect(notes.filter((note) => Buffer.from(file).includes(note, 'latin1'))).toEqual(notes);
    const picture = await decodeHeic(file);
    if (!onMac) {
      expect(picture).toEqual({ refused: 'no-decoder' });
      return;
    }
    if ('refused' in picture) throw new Error(picture.refused);
    const png = Buffer.from(picture.png);
    const types: string[] = [];
    for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) types.push(png.toString('latin1', at + 4, at + 8));
    expect(types).toEqual(['IHDR', 'sRGB', 'IDAT', 'IEND']);
    expect(notes.filter((note) => png.includes(note, 'latin1'))).toEqual([]);
  });

  it('refuses a file of any orientation with zeros for its picture data, for which the decoder can draw a black picture', async () => {
    const answers: string[] = [];
    for (const file of orientations) answers.push(answer(await decodeHeic(file.slice().fill(0, pictureData(file)))));
    expect(answers).toEqual(orientations.map(() => (onMac ? 'unreadable' : 'no-decoder')));
    expect(readdirSync(folder)).toEqual([]);
  });

  it('answers a cut file that gets past the check of its index with a refusal or a picture, and leaves no file behind', async () => {
    if (!systemTool) {
      expect(await decodeHeic(quarters)).toEqual({ refused: 'no-decoder' });
      return;
    }
    const tool = systemTool;
    const before = hiddenFiles();
    const cut = quarters.slice(0, (pictureData(quarters) + quarters.length) / 2);
    const steps: HeicTool['steps'] = async function* (files) {
      writeFileSync(files.source, cut);
      yield* tool.steps(files);
    };
    // Versions of macOS differ in what they make of it.
    expect(['unreadable', 'png 120x80']).toContain(answer(await decodeHeic(quarters, { ...tool, steps })));
    expect(readdirSync(folder)).toEqual([]);
    await noneNewSince(before);
  });

  it('leaves no hidden file of a decoder that fails', async () => {
    const before = hiddenFiles();
    expect(answer(await decodeHeic(quarters.slice().fill(0, pictureData(quarters))))).toBe(onMac ? 'unreadable' : 'no-decoder');
    await noneNewSince(before);
  });

  it('ends the decoder at the time limit and leaves neither its files nor its process', async () => {
    if (!systemTool) {
      expect(await decodeHeic(quarters)).toEqual({ refused: 'no-decoder' });
      return;
    }
    const tool = systemTool;
    const before = hiddenFiles();
    expect(answer(await decodeHeic(fixture('large'), { ...tool, limitMs: 500 }))).toBe('too-slow');
    expect(readdirSync(folder)).toEqual([]);
    await noneNewSince(before);
    expect(execFileSync('/bin/ps', ['-A', '-ww', '-o', 'args='], { encoding: 'utf8' }).split('\n').filter((line) => line.startsWith(tool.path) && line.includes(folder))).toEqual([]);
  });
});

describe('the hidden files of the decoder in the temporary folder', () => {
  // Off macOS the app has no decoder that writes such files, so a tool that does so there keeps them.
  const place = (): string => (onMac ? userTemp : folder);
  // The script writes a file as the decoder does, does `extra`, and ends in one of the two ways that leave the file there.
  const make = `
    const [folder, name, outside] = JSON.parse(process.argv[1]);
    const path = (end) => folder + '/.' + name + '-' + end;
    fs.writeFileSync(path('aB3dE6'), 'part');`;
  // macOS 26 ends the name with four characters, macOS 27 with six.
  const ends: [string, string, string][] = [
    ['fails', `console.error('Error: Unable to write image to file ' + folder + '/' + name); process.exit(13);`, 'unreadable'],
    ['is ended', `for (const file of fs.readdirSync(folder)) if (file.includes(name)) fs.openSync(folder + '/' + file); setInterval(() => {}, 1000);`, 'too-slow'],
  ];
  // What is left of the files with the name of the run; `older` is one from before it.
  const leftBy = async (extra: string, end: string, refused: string, older?: string): Promise<string[]> => {
    const name = randomUUID().toUpperCase();
    const left = (): string[] => readdirSync(place()).filter((file) => file.includes(name)).toSorted();
    writeFileSync(join(folder, 'outside'), 'kept');
    if (older !== undefined) {
      const path = join(place(), `.${name}-${older}`);
      writeFileSync(path, 'from an earlier time');
      // On this file system an earlier change time moves the time of birth back too.
      utimesSync(path, 1_500_000_000, 1_500_000_000);
    }
    try {
      const tool: HeicTool = { path: process.execPath, steps: () => [['-e', make + extra + end, JSON.stringify([place(), name, join(folder, 'outside')])]], limitMs: 1500 };
      expect(await decodeHeic(quarters, tool)).toEqual({ refused });
      expect(readFileSync(join(folder, 'outside'), 'utf8')).toBe('kept');
      return left().map((file) => file.replace(name, 'NAME'));
    } finally {
      for (const file of left()) {
        const path = join(place(), file);
        if (onMac) execFileSync('/usr/bin/chflags', ['-h', 'nouchg', path]);
        rmSync(path, { recursive: true, force: true });
      }
    }
  };

  if (!onMac) {
    it.each(ends)('stay on this system when a tool %s, as the app looks for them on macOS only', async (_name, end, refused) => {
      expect(await leftBy('', end, refused)).toEqual(['.NAME-aB3dE6']);
    });
    return;
  }

  it.each([
    ['in other words', `'Could not save ' + folder + '/' + name + ' (error 13)'`],
    ['with the dot of its name', `'Error: Unable to write image to file ' + folder + '/.' + name`],
    ['with its whole name', `'Error: Unable to write image to file ' + path('aB3dE6')`],
    ['by its full path', `'Error: Unable to write image to file /private' + folder + '/' + name`],
  ])('its file goes when the tool names it %s', async (_case, text) => {
    expect(await leftBy('', `console.error(${text}); process.exit(13);`, 'unreadable')).toEqual([]);
  });

  describe.each(ends)('when it %s, on macOS', (_name, end, refused) => {
    it.each<[string, string, string[], string?]>([
      ['its file goes', '', []],
      ['its file goes under a name with a shorter end', `fs.writeFileSync(path('aB3d'), '');`, []],
      ['a file with an end between the two stays', `fs.writeFileSync(path('aB3dE'), '');`, ['.NAME-aB3dE']],
      ['a file with a longer end stays', `fs.writeFileSync(path('aB3dE6x'), '');`, ['.NAME-aB3dE6x']],
      ['a file without the dot stays', `fs.writeFileSync(folder + '/' + name + '-aB3dE6', '');`, ['NAME-aB3dE6']],
      ['a folder stays', `fs.mkdirSync(path('folder'));`, ['.NAME-folder']],
      ['a link stays, and the file it points to', `fs.symlinkSync(outside, path('linked'));`, ['.NAME-linked']],
      ['a file from before the run stays', '', ['.NAME-before'], 'before'],
      [
        'a file that cannot be removed does not save the ones around it',
        `for (const end of ['000000', 'locked', 'zzzzzz']) fs.writeFileSync(path(end), ''); child_process.execFileSync('/usr/bin/chflags', ['uchg', path('locked')]);`,
        ['.NAME-locked'],
      ],
    ])('%s', async (_case, extra, expected, older) => {
      expect(await leftBy(extra, end, refused, older)).toEqual(expected);
    });

    it('a file of another user stays', async () => {
      vi.spyOn(process, 'getuid').mockReturnValue((process.getuid?.() ?? 0) + 1);
      expect(await leftBy('', end, refused)).toEqual(['.NAME-aB3dE6']);
    });
  });
});

describe('removeStaleFolders', () => {
  const stale = 'framequilt-heic-aB3dE6';
  const age = (name: string, seconds: number): void => {
    const time = Date.now() / 1000 - seconds;
    utimesSync(join(folder, name), time, time);
  };

  it('removes the folder that an ended app left, without following a link in it', () => {
    mkdirSync(join(folder, 'outside'));
    writeFileSync(join(folder, 'outside', 'file'), 'kept');
    mkdirSync(join(folder, stale));
    writeFileSync(join(folder, stale, 'source'), quarters);
    symlinkSync(join(folder, 'outside'), join(folder, stale, 'picture'), 'junction');
    age(stale, 120);
    removeStaleFolders();
    expect(readdirSync(folder)).toEqual(['outside']);
    expect(readFileSync(join(folder, 'outside', 'file'), 'utf8')).toBe('kept');
  });

  it.each<[string, string, (path: string) => void]>([
    ['a folder with a longer name', `${stale}x`, mkdirSync],
    ['a folder with a shorter name', 'framequilt-heic-aB3dE', mkdirSync],
    ['a folder with another start', `x${stale}`, mkdirSync],
    ['a file with the name of such a folder', stale, (path) => { writeFileSync(path, ''); }],
  ])('leaves %s', (_name, name, make) => {
    make(join(folder, name));
    age(name, 120);
    removeStaleFolders();
    expect(readdirSync(folder)).toEqual([name]);
  });

  it('leaves a link with the name of such a folder, and what it points to', () => {
    mkdirSync(join(folder, 'outside'));
    writeFileSync(join(folder, 'outside', 'file'), 'kept');
    symlinkSync(join(folder, 'outside'), join(folder, stale), 'junction');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
    removeStaleFolders();
    expect(readdirSync(folder).toSorted()).toEqual([stale, 'outside']);
    expect(existsSync(join(folder, 'outside', 'file'))).toBe(true);
  });

  it('leaves a folder young enough to belong to another running app', () => {
    mkdirSync(join(folder, stale));
    age(stale, 40);
    removeStaleFolders();
    expect(readdirSync(folder)).toEqual([stale]);
  });

  it('leaves the folder of a conversion of this app, however old', async () => {
    let kept: string[] = [];
    const tool: HeicTool = {
      ...scripted(''),
      steps: () => {
        const own = readdirSync(folder);
        for (const name of own) age(name, 120);
        removeStaleFolders();
        kept = readdirSync(folder);
        expect(kept).toEqual(own);
        return [];
      },
    };
    await decodeHeic(quarters, tool);
    expect(kept).toHaveLength(1);
  });

  // One folder can have two paths: other letter case on macOS and Windows, and a short name on Windows.
  const otherPath = (): string => join(dirname(folder), basename(folder).toUpperCase());
  it(existsSync(join(import.meta.dirname, 'HEIC.TEST.TS')) ? 'leaves the folder of a conversion of this app under another path of the same place' : 'finds nothing under another letter case, which is another place on this system', async () => {
    let kept: string[] = [];
    const tool: HeicTool = {
      ...scripted(''),
      steps: () => {
        const own = readdirSync(folder);
        for (const name of own) age(name, 120);
        for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, otherPath());
        removeStaleFolders();
        kept = readdirSync(folder);
        expect(kept).toEqual(own);
        return [];
      },
    };
    await decodeHeic(quarters, tool);
    expect(kept).toHaveLength(1);
  });

  it('looks a second time once the tool of an app ended by force has surely ended and its folder is old enough', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'], now: Date.now() });
    try {
      mkdirSync(join(folder, stale));
      removeStaleFoldersTwice();
      // The last change such a tool can make, at the end of its time limit.
      vi.advanceTimersByTime(30_000);
      age(stale, 0);
      vi.advanceTimersByTime(59_000);
      expect(readdirSync(folder)).toEqual([stale]);
      vi.advanceTimersByTime(5000);
      expect(readdirSync(folder)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves a folder of another user', () => {
    // Windows gives every file the number 0 and has no such call, so a stand-in puts the rule to the test there too.
    const own = Object.getOwnPropertyDescriptor(process, 'getuid');
    const other = (process.getuid?.() ?? 0) + 1;
    Object.defineProperty(process, 'getuid', { value: () => other, configurable: true, writable: true });
    try {
      mkdirSync(join(folder, stale));
      age(stale, 120);
      removeStaleFolders();
      expect(readdirSync(folder)).toEqual([stale]);
    } finally {
      if (own) Object.defineProperty(process, 'getuid', own);
      else Reflect.deleteProperty(process, 'getuid');
    }
    removeStaleFolders();
    expect(readdirSync(folder)).toEqual([]);
  });

  it('does nothing when there is no temporary folder', () => {
    vi.stubEnv('TMPDIR', join(folder, 'missing'));
    vi.stubEnv('TEMP', join(folder, 'missing'));
    expect(removeStaleFolders).not.toThrow();
  });
});

describe('decodeHeic', () => {
  const huge = new Uint8Array(assetLimits.fileBytes + 1);
  huge.set(quarters);
  const zeros = new Uint8Array(assetLimits.fileBytes);
  zeros.set(quarters.subarray(0, 36));
  it.each([
    ['a file over the size cap', huge, 'file-too-large'],
    ['a stated size over the pixel cap', withStatedSize(65_536, 65_536), 'too-many-pixels'],
    ['a stated side over the cap', withStatedSize(assetLimits.side + 1, 1), 'too-many-pixels'],
    ['a stated size of zero', withStatedSize(0, 0), 'unreadable'],
    ['a brand of another kind of file', new Uint8Array(Buffer.from(Buffer.from(quarters).toString('latin1').replaceAll('heic', 'isom'), 'latin1')), 'unreadable'],
    ['a PNG', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'unreadable'],
    ['no bytes', new Uint8Array(), 'unreadable'],
    ['zeros after the header', zeros, 'unreadable'],
  ])('refuses %s before it runs the decoder', async (_name, bytes, refused) => {
    let ran = false;
    const tool: HeicTool = {
      ...scripted(''),
      steps: () => {
        ran = true;
        return [];
      },
    };
    expect(await decodeHeic(bytes, tool)).toEqual({ refused });
    expect(ran).toBe(false);
    expect(readdirSync(folder)).toEqual([]);
  });

  const others = ['transparent', 'display-p3', 'ten-bit', 'personal', 'large'].map(fixture);
  it.each<[string, (file: Uint8Array<ArrayBuffer>, data: number) => Uint8Array<ArrayBuffer>]>([
    ['without its last byte', (file) => file.slice(0, -1)],
    ['cut in the middle of its picture data', (file, data) => file.slice(0, (data + file.length) / 2)],
    ['cut after a tenth of its picture data', (file, data) => file.slice(0, data + (file.length - data) / 10)],
    ['cut before its picture data', (file, data) => file.slice(0, data)],
  ])('refuses a file %s on every system, before it runs the decoder', async (_name, cut) => {
    let runs = 0;
    const tool: HeicTool = {
      ...scripted(''),
      steps: () => {
        runs += 1;
        return [];
      },
    };
    for (const file of [...orientations, ...others]) {
      expect(await decodeHeic(cut(file, pictureData(file)), tool)).toEqual({ refused: 'unreadable' });
      expect(await decodeHeic(cut(file, pictureData(file)), null)).toEqual({ refused: 'unreadable' });
      expect(runs).toBe(0);
      // The same file whole reaches the tool.
      await decodeHeic(file, tool);
      expect(runs).toBe(1);
      runs = 0;
    }
  });

  it('says so when the system has no decoder, or its tool is gone', async () => {
    expect(await decodeHeic(quarters, null)).toEqual({ refused: 'no-decoder' });
    expect(await decodeHeic(quarters, { ...scripted(''), path: join(folder, 'missing') })).toEqual({ refused: 'no-decoder' });
    expect(readdirSync(folder)).toEqual([]);
  });

  it('converts one file at a time', async () => {
    let now = 0;
    const most: number[] = [];
    const tool: HeicTool = {
      ...scripted(''),
      steps: function* () {
        now += 1;
        most.push(now);
        yield ['-e', ''];
        now -= 1;
      },
    };
    await Promise.all([decodeHeic(quarters, tool), decodeHeic(quarters, tool), decodeHeic(quarters, tool)]);
    expect(most).toEqual([1, 1, 1]);
  });

  it('refuses a file at once as busy while as many wait as may, and takes files again once they are done', async () => {
    const tool: HeicTool = { ...scripted(''), steps: () => [] };
    const asked = Array.from({ length: heicWaiting + 1 }, () => decodeHeic(quarters, tool));
    let done = 0;
    for (const turn of asked) void turn.then(() => { done += 1; });
    expect(await decodeHeic(quarters, tool)).toEqual({ refused: 'busy' });
    expect(done).toBe(0);
    // The tool writes no picture, so a file that had its turn is unreadable.
    expect(await Promise.all(asked)).toEqual(asked.map(() => ({ refused: 'unreadable' })));
    expect(await decodeHeic(quarters, tool)).toEqual({ refused: 'unreadable' });
  });

  it('gives the tool nothing of the environment of the app', async () => {
    vi.stubEnv('FRAMEQUILT_TEST_SECRET', 'secret');
    const seen = join(folder, 'seen');
    await decodeHeic(quarters, scripted(`fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify(Object.keys(process.env)))`));
    expect(JSON.parse(readFileSync(seen, 'utf8'))).not.toContain('FRAMEQUILT_TEST_SECRET');
  });

  it('hands the tool the bytes in a folder and a file that only the user can open, under names of its own', async () => {
    const seen: { source: string; modes: number[]; bytes: Uint8Array }[] = [];
    const tool: HeicTool = {
      ...scripted(''),
      steps: ({ source }) => {
        seen.push({ source, modes: [join(source, '..'), source].map((path) => statSync(path).mode & 0o777), bytes: new Uint8Array(readFileSync(source)) });
        return [];
      },
    };
    await decodeHeic(quarters, tool);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.bytes).toEqual(quarters);
    const source = seen[0]?.source ?? '';
    expect(basename(source)).toBe('source');
    expect(basename(dirname(source))).toMatch(/^framequilt-heic-\w{6}$/);
    // Windows can give one folder a long and a short path.
    expect(realpathSync.native(dirname(dirname(source)))).toBe(realpathSync.native(folder));
    // Windows keeps no such modes; its temporary folder belongs to the user.
    if (process.platform !== 'win32') expect(seen[0]?.modes).toEqual([0o700, 0o600]);
    expect(readdirSync(folder)).toEqual([]);
  });

  it.each([
    ['fails', 'process.exit(13)', 'unreadable'],
    ['writes nothing', '', 'unreadable'],
    ['writes something that is not a PNG', 'fs.writeFileSync(process.argv[2], "no picture")', 'unreadable'],
    ['writes a PNG with a chunk longer than the file', 'fs.writeFileSync(process.argv[2], Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489ffffffff49444154", "hex"))', 'unreadable'],
    ['prints without end', 'for (;;) fs.writeSync(1, "x".repeat(65536))', 'unreadable'],
    ['writes a PNG over the size cap', `fs.writeFileSync(process.argv[2], ""); fs.truncateSync(process.argv[2], ${String(assetLimits.fileBytes + 1)})`, 'png-too-large'],
  ])('refuses the file when the tool %s, and leaves no file behind', async (_name, script, refused) => {
    expect(await decodeHeic(quarters, scripted(script))).toEqual({ refused });
    expect(readdirSync(folder)).toEqual([]);
  });

  it('ends a tool that hangs at the time limit, and decodes the next file', async () => {
    const pidFile = join(folder, 'pid');
    const hang = scripted(`fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`, 1500);
    const png = Buffer.from((await encodePng(new Uint8Array([0, 0, 255, 255]), 1, 1)) ?? []).toString('base64');
    const [hung, next] = await Promise.all([decodeHeic(quarters, hang), decodeHeic(quarters, scripted(`fs.writeFileSync(process.argv[2], Buffer.from("${png}", "base64"))`))]);
    expect(hung).toEqual({ refused: 'too-slow' });
    expect(answer(next)).toBe('png 1x1');
    expect(running(Number(readFileSync(pidFile, 'utf8')))).toBe(false);
    expect(readdirSync(folder)).toEqual(['pid']);
  });
});
