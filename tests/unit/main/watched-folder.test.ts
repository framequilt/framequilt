import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { open, opendir, realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFolderWatch, watchLimits, type FolderWatch, type WatchSystem } from '../../../src/main/watched-folder';
import { assetLimits } from '../../../src/shared/image-bytes';

// The real calls, which a test can hold up or follow once.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, open: vi.fn(actual.open), opendir: vi.fn(actual.opendir), realpath: vi.fn(actual.realpath), stat: vi.fn(actual.stat) };
});

const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// Only the start tells the format here; `mark` makes one picture differ from another, also in size.
const png = (mark = 0): Uint8Array => new Uint8Array([...signature, ...new Array<number>(mark + 1).fill(mark)]);

// Time that moves only when a test says so, and hints that only a test gives.
const fakeSystem = () => {
  let now = 0;
  let hint = (): void => undefined;
  let fail = (): void => undefined;
  let open = 0;
  const timers = new Set<{ due: number; run: () => Promise<void> }>();
  const system: WatchSystem = {
    watch: (_path, onHint, onError) => {
      open += 1;
      hint = onHint;
      fail = onError;
      return () => {
        open -= 1;
      };
    },
    after: (ms, run) => {
      const timer = { due: now + ms, run };
      timers.add(timer);
      return () => {
        timers.delete(timer);
      };
    },
    now: () => now,
  };
  const pass = async (ms: number): Promise<void> => {
    const end = now + ms;
    // Far more looks than any pass here can hold, so looks that follow each other without a gap fail the test instead of hanging it.
    for (let runs = 0; ; runs += 1) {
      if (runs > 100) throw new Error('One look follows the other without a gap');
      const [timer] = [...timers].filter(({ due }) => due <= end).sort((a, b) => a.due - b.due);
      if (!timer) break;
      timers.delete(timer);
      now = timer.due;
      await timer.run();
    }
    now = end;
  };
  // A look of its own, not the regular one: that one comes much later after a look.
  const soon = (): boolean => [...timers].some(({ due }) => due <= now + watchLimits.gapMs);
  return { system, pass, hint: () => { hint(); }, fail: () => { fail(); }, timers, soon, open: () => open };
};

let root = '';
let folder = '';
let time: ReturnType<typeof fakeSystem>;
let news = 0;
let watch: FolderWatch;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'framequilt-watch-test-'));
  folder = join(root, 'Shots');
  mkdirSync(folder);
  time = fakeSystem();
  news = 0;
  watch = createFolderWatch(() => {
    news += 1;
  }, time.system);
  writeFileSync(join(folder, 'old.png'), png());
  await watch.start(folder);
  await time.pass(5000);
});
afterEach(() => {
  watch.stop();
  rmSync(root, { recursive: true, force: true });
});

const write = (name: string, bytes: Uint8Array | string = png(1)): void => {
  writeFileSync(join(folder, name), bytes);
};
// Takes every file that waits, as the page does.
const taken = async (): Promise<string[]> => {
  const names: string[] = [];
  for (;;) {
    const { file } = await watch.next();
    if (!file) return names.toSorted();
    names.push(file.bytes ? file.name : `${file.name} too large`);
  }
};
// A refresh whose look is due at once.
const refresh = async (): Promise<{ nothingNew: boolean }> => {
  const answer = watch.refresh();
  await time.pass(0);
  return answer;
};
// Long enough for a hint and the two looks a file needs.
const settle = async (): Promise<string[]> => {
  time.hint();
  await time.pass(watchLimits.settleMs + 2 * watchLimits.gapMs);
  return taken();
};

// Holds the next call back until `release`, as a slow disk does.
const holdNext = (call: { getMockImplementation: () => ((...args: never[]) => unknown) | undefined; mockImplementationOnce: (run: never) => unknown }) => {
  let release = (): void => undefined;
  let begin = (): void => undefined;
  const called = new Promise<void>((resolve) => { begin = resolve; });
  const held = new Promise<void>((resolve) => { release = resolve; });
  const real = call.getMockImplementation();
  call.mockImplementationOnce((async (...args: never[]) => {
    begin();
    await held;
    return real?.(...args);
  }) as never);
  return { called, release: () => { release(); } };
};

describe('createFolderWatch', () => {
  it('gives the name of the folder and no part of its path', async () => {
    expect(await watch.start(folder)).toEqual({ id: 2, name: 'Shots', state: 'watching' });
    expect((await watch.next()).folder).toEqual({ id: 2, name: 'Shots', state: 'watching' });
  });

  it('leaves the files that were there at the start', async () => {
    expect(await settle()).toEqual([]);
    expect(news).toBe(0);
  });

  it('gives a new file once, with its bytes, and says that there is news', async () => {
    write('new.png', png(3));
    time.hint();
    await time.pass(3000);
    expect(news).toBe(1);
    expect(await watch.next()).toEqual({ folder: { id: 1, name: 'Shots', state: 'watching' }, file: { name: 'new.png', bytes: png(3) } });
    expect(await settle()).toEqual([]);
  });

  it('gives a file that was there at the start once it changes, and each later change', async () => {
    write('old.png', png(1));
    expect(await settle()).toEqual(['old.png']);
    write('old.png', png(2));
    expect(await settle()).toEqual(['old.png']);
  });

  it('gives a file that changed its time but not its size', async () => {
    utimesSync(join(folder, 'old.png'), 1_600_000_000, 1_600_000_000);
    expect(await settle()).toEqual(['old.png']);
  });

  it('gives a file that was written under another name and renamed, under its last name only', async () => {
    write('part.tmp');
    time.hint();
    await time.pass(watchLimits.settleMs);
    renameSync(join(folder, 'part.tmp'), join(folder, 'old.png'));
    expect(await settle()).toEqual(['old.png']);
  });

  it('waits for a file that still grows until two looks see it the same', async () => {
    write('grows.png', png(1));
    time.hint();
    await time.pass(watchLimits.settleMs);
    for (let size = 2; size < 6; size += 1) {
      write('grows.png', png(size));
      await time.pass(watchLimits.gapMs);
      expect(await taken()).toEqual([]);
    }
    await time.pass(watchLimits.gapMs);
    expect((await watch.next()).file).toEqual({ name: 'grows.png', bytes: png(5) });
  });

  it('gives no file that changes between the last look and the read, until it rests again', async () => {
    write('late.png', png(1));
    time.hint();
    await time.pass(3000);
    write('late.png', png(7));
    expect(await taken()).toEqual([]);
    await time.pass(3000);
    expect((await watch.next()).file).toEqual({ name: 'late.png', bytes: png(7) });
  });

  it('gives no file that changes while it is read, until it rests again', async () => {
    write('late.png', png(1));
    time.hint();
    await time.pass(3000);
    const { open: openFile } = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    vi.mocked(open).mockImplementationOnce(async (...args) => {
      const handle = await openFile(...args);
      const read = handle.read.bind(handle);
      const change = (...how: Parameters<typeof read>) => {
        utimesSync(join(folder, 'late.png'), 1_700_000_000, 1_700_000_000);
        return read(...how);
      };
      return Object.assign(handle, { read: change });
    });
    expect(await taken()).toEqual([]);
    await time.pass(3000);
    expect(await taken()).toEqual(['late.png']);
  });

  it('gives a file again that left the folder and came back as it was', async () => {
    const aside = join(root, 'aside');
    renameSync(join(folder, 'old.png'), aside);
    expect(await settle()).toEqual([]);
    renameSync(aside, join(folder, 'old.png'));
    expect(await settle()).toEqual(['old.png']);
  });

  it('does not wait for a file that left the folder before it rested', async () => {
    write('brief.png');
    time.hint();
    await time.pass(watchLimits.settleMs);
    rmSync(join(folder, 'brief.png'));
    await time.pass(watchLimits.gapMs);
    expect(time.soon()).toBe(false);
    await time.pass(watchLimits.gapMs);
    expect(await refresh()).toEqual({ nothingNew: true });
  });

  it('forgets a file that goes before it is taken, and gives one that comes back', async () => {
    write('gone.png');
    time.hint();
    await time.pass(3000);
    rmSync(join(folder, 'gone.png'));
    expect(await taken()).toEqual([]);
    rmSync(join(folder, 'old.png'));
    expect(await settle()).toEqual([]);
    write('old.png');
    expect(await settle()).toEqual(['old.png']);
  });

  it('skips links, folders and hidden files, and gives names with odd characters', async () => {
    const outside = join(root, 'outside.png');
    writeFileSync(outside, png());
    const names = ["it's 100% #1 (é) 日本.png", ' spaced  .png', '%2e%2e%2fup.png'];
    names.forEach((name) => { write(name); });
    write('.hidden.png');
    write('..png');
    mkdirSync(join(folder, 'folder.png'));
    writeFileSync(join(folder, 'folder.png', 'inside.png'), png());
    // Windows lets only an administrator make a link to a file; a junction to a folder is the link anyone can make there.
    if (process.platform === 'win32') symlinkSync(root, join(folder, 'link.png'), 'junction');
    else symlinkSync(outside, join(folder, 'link.png'));
    expect(await settle()).toEqual(names.toSorted());
    // What is skipped does not wait to be tried again either.
    expect(time.soon()).toBe(false);
  });

  it('never opens a link or a pipe that took the place of a file after the look', async () => {
    write('swapped.png');
    write('piped.png');
    utimesSync(join(folder, 'swapped.png'), 1_700_000_000, 1_700_000_000);
    time.hint();
    await time.pass(3000);
    for (const name of ['swapped.png', 'piped.png']) rmSync(join(folder, name));
    if (process.platform === 'win32') {
      symlinkSync(root, join(folder, 'swapped.png'), 'junction');
      mkdirSync(join(folder, 'piped.png'));
    } else {
      const outside = join(root, 'outside.png');
      // The same size and time as the file it replaces, so only the link gives it away.
      writeFileSync(outside, png(1));
      utimesSync(outside, 1_700_000_000, 1_700_000_000);
      symlinkSync(outside, join(folder, 'swapped.png'));
      execFileSync('mkfifo', [join(folder, 'piped.png')]);
    }
    expect(await taken()).toEqual([]);
  });

  it('skips a name that reads like a path, where a system allows one', async () => {
    // A backslash separates folders on Windows, so no file can have this name there.
    if (process.platform !== 'win32') write('up\\..\\x.png');
    write('plain.png');
    expect(await settle()).toEqual(['plain.png']);
  });

  it('skips a file that is no picture, whatever its name says, until it becomes one', async () => {
    write('notes.png', 'not a picture');
    write('empty.png', '');
    expect(await settle()).toEqual([]);
    write('notes.png', png(4));
    expect(await settle()).toEqual(['notes.png']);
  });

  it('names a picture over the size cap without its bytes, once, and skips another file over it', async () => {
    for (const [name, start] of [['huge.png', png()], ['huge.mov', 'film']] as const) {
      write(name, start);
      truncateSync(join(folder, name), assetLimits.fileBytes + 1);
    }
    expect(await settle()).toEqual(['huge.png too large']);
    expect(await settle()).toEqual([]);
  });

  it('names no picture that grows over the size cap after the look, until it rests again', async () => {
    write('grows.png');
    time.hint();
    await time.pass(3000);
    truncateSync(join(folder, 'grows.png'), assetLimits.fileBytes + 1);
    expect(await taken()).toEqual([]);
    expect(await settle()).toEqual(['grows.png too large']);
  });

  it('tries a file it cannot open again at later looks, and stops after a while', async () => {
    write('locked.png');
    time.hint();
    await time.pass(watchLimits.settleMs + watchLimits.gapMs);
    // The bytes stay the same, so every look finds it ready and every read fails.
    const locked = join(folder, 'locked.png');
    const other = join(root, 'aside');
    let looks = 0;
    for (; looks < 100; looks += 1) {
      renameSync(locked, other);
      expect(await taken()).toEqual([]);
      renameSync(other, locked);
      if (!time.soon()) break;
      await time.pass(watchLimits.gapMs);
    }
    expect(looks).toBe(watchLimits.tries - 1);
    expect(await settle()).toEqual([]);
    await refresh();
    await time.pass(3000);
    expect(await taken()).toEqual(['locked.png']);
  });

  it('looks at most once a gap, however many hints come', async () => {
    write('a.png');
    for (let hints = 0; hints < 1000; hints += 1) time.hint();
    expect(time.timers.size).toBe(1);
    await time.pass(watchLimits.settleMs);
    expect(news).toBe(0);
    time.hint();
    await time.pass(watchLimits.gapMs - 1);
    expect(news).toBe(0);
    await time.pass(1);
    expect(news).toBe(1);
  });

  it('gives many files in parts, each after a look of its own, and loses none', async () => {
    const names = Array.from({ length: 2 * watchLimits.filesPerLook + 5 }, (_, index) => `shot ${String(index).padStart(3, '0')}.png`);
    names.forEach((name) => { write(name); });
    const parts = [await settle()];
    while (time.soon()) {
      await time.pass(watchLimits.gapMs);
      parts.push(await taken());
    }
    expect(parts.map((part) => part.length)).toEqual([watchLimits.filesPerLook, watchLimits.filesPerLook, 5]);
    expect(parts.flat().toSorted()).toEqual(names);
  });

  it('looks no more than usual while a full list waits for the page', async () => {
    for (let index = 0; index <= watchLimits.filesPerLook; index += 1) write(`${String(index)}.png`);
    time.hint();
    await time.pass(10_000);
    const full = 5000 + watchLimits.settleMs + watchLimits.gapMs;
    expect([...time.timers].map(({ due }) => due)).toEqual([full + 2 * watchLimits.regularMs]);
  });

  it('looks at once on a refresh and says when nothing is new', async () => {
    expect(await refresh()).toEqual({ nothingNew: true });
    write('missed.png');
    await time.pass(watchLimits.gapMs);
    expect(await refresh()).toEqual({ nothingNew: false });
    await time.pass(watchLimits.gapMs);
    expect(await taken()).toEqual(['missed.png']);
  });

  it('keeps to the gap when refreshes follow each other', async () => {
    await refresh();
    const answers = [watch.refresh(), watch.refresh()];
    expect([...time.timers].map(({ due }) => due)).toEqual([5000 + watchLimits.gapMs]);
    await time.pass(watchLimits.gapMs);
    expect(await Promise.all(answers)).toEqual([{ nothingNew: true }, { nothingNew: true }]);
  });

  it('answers a refresh when the watch stops before the look', async () => {
    const answer = watch.refresh();
    watch.stop();
    expect(await answer).toEqual({ nothingNew: false });
  });

  it.each<[string, () => void]>([
    ['removed', () => { rmSync(folder, { recursive: true }); }],
    ['renamed', () => { renameSync(folder, join(root, 'Other')); }],
    ['replaced by another of the same name', () => {
      renameSync(folder, join(root, 'Other'));
      mkdirSync(folder);
      write('stranger.png');
    }],
    ['replaced by a link', () => {
      renameSync(folder, join(root, 'Other'));
      mkdirSync(join(root, 'Elsewhere'));
      symlinkSync(join(root, 'Elsewhere'), folder, 'junction');
    }],
  ])('ends when the folder is %s, and says so once', async (_name, change) => {
    change();
    expect(await settle()).toEqual([]);
    expect(await watch.next()).toEqual({ folder: { id: 1, name: 'Shots', state: 'gone' }, file: null });
    expect(news).toBe(1);
    expect(time.open()).toBe(0);
    expect(time.timers.size).toBe(0);
  });

  it('ends without a hint when a folder around it is renamed', async () => {
    const outer = join(root, 'Outer');
    mkdirSync(join(outer, 'Shots'), { recursive: true });
    await watch.start(join(outer, 'Shots'));
    await time.pass(watchLimits.gapMs);
    renameSync(outer, join(root, 'Renamed'));
    await time.pass(watchLimits.regularMs);
    expect(news).toBe(1);
    expect(await watch.next()).toEqual({ folder: { id: 2, name: 'Shots', state: 'gone' }, file: null });
    expect([time.open(), time.timers.size]).toEqual([0, 0]);
  });

  it('looks by itself at a slow pace, and gives a change that came without a hint', async () => {
    const next = watchLimits.gapMs + watchLimits.regularMs;
    expect([...time.timers].map(({ due }) => due)).toEqual([next]);
    write('unheard.png');
    await time.pass(next - 5000 + watchLimits.gapMs);
    expect(await taken()).toEqual(['unheard.png']);
    expect([...time.timers].map(({ due }) => due)).toEqual([next + watchLimits.gapMs + watchLimits.regularMs]);
  });

  it('starts no second look while one still runs', async () => {
    const slow = holdNext(vi.mocked(stat));
    vi.mocked(opendir).mockClear();
    const first = time.pass(watchLimits.gapMs);
    await slow.called;
    time.hint();
    const second = time.pass(watchLimits.settleMs);
    slow.release();
    await Promise.all([first, second]);
    expect(vi.mocked(opendir)).toHaveBeenCalledTimes(1);
  });

  it('reads nothing from a folder that took the place of the watched one after the look', async () => {
    write('new.png');
    time.hint();
    await time.pass(3000);
    renameSync(folder, join(root, 'Other'));
    mkdirSync(folder);
    write('new.png');
    expect(await watch.next()).toMatchObject({ folder: { state: 'gone' }, file: null });
  });

  it('ends when the system can no longer watch the folder', async () => {
    time.fail();
    expect(await watch.next()).toMatchObject({ folder: { state: 'gone' }, file: null });
    expect(news).toBe(1);
  });

  it('ends when the folder grows past the number of entries it looks at, and starts none there', async () => {
    for (let index = 0; index < watchLimits.entries; index += 1) write(`${String(index)}.txt`, '');
    await settle();
    expect((await watch.next()).folder).toMatchObject({ state: 'too-many' });
    expect(await watch.start(folder)).toEqual({ id: 2, name: 'Shots', state: 'too-many' });
    expect(time.open()).toBe(0);
  });

  it('says so when the chosen folder cannot be read', async () => {
    expect(await watch.start(join(root, 'missing'))).toEqual({ id: 2, name: 'missing', state: 'gone' });
  });

  it('watches one folder at a time: a new choice replaces the one before with all that waited', async () => {
    write('waits.png');
    time.hint();
    await time.pass(3000);
    const other = join(root, 'Next');
    mkdirSync(other);
    await watch.start(other);
    expect([time.open(), time.timers.size]).toEqual([1, 1]);
    expect(await taken()).toEqual([]);
    writeFileSync(join(other, 'b.png'), png());
    await time.pass(watchLimits.gapMs);
    expect(await settle()).toEqual(['b.png']);
  });

  it.each([
    ['is looked up', () => holdNext(vi.mocked(realpath))],
    ['is listed', () => holdNext(vi.mocked(opendir))],
  ])('watches nothing after a stop that comes while the opened folder %s', async (_name, hold) => {
    const slow = hold();
    const opening = watch.start(folder);
    await slow.called;
    watch.stop();
    slow.release();
    expect(await opening).toBeNull();
    expect(await watch.next()).toEqual({ folder: null, file: null });
    expect([time.open(), time.timers.size]).toEqual([0, 0]);
  });

  it.each([
    ['a second choice', () => undefined],
    ['a stop and a second choice', () => { watch.stop(); }],
  ])('watches the last folder chosen when %s comes while the first still opens, without waiting for that one', async (_name, between) => {
    const other = join(root, 'Next');
    mkdirSync(other);
    const slow = holdNext(vi.mocked(realpath));
    const first = watch.start(folder);
    between();
    expect(await watch.start(other)).toEqual({ id: 3, name: 'Next', state: 'watching' });
    slow.release();
    expect(await first).toBeNull();
    expect((await watch.next()).folder).toEqual({ id: 3, name: 'Next', state: 'watching' });
    expect([time.open(), time.timers.size]).toEqual([1, 1]);
  });

  it('opens the next folder while a look at the one before gets no answer', async () => {
    const dead = holdNext(vi.mocked(stat));
    const look = time.pass(watchLimits.gapMs);
    await dead.called;
    const other = join(root, 'Next');
    mkdirSync(other);
    expect(await watch.start(other)).toEqual({ id: 2, name: 'Next', state: 'watching' });
    dead.release();
    await look;
    expect(news).toBe(0);
  });

  it.each<[string, (other: string) => unknown, { id: number; name: string; state: string } | null]>([
    ['opens', () => undefined, { id: 2, name: 'Next', state: 'watching' }],
    ['is not there', (other) => { rmSync(other, { recursive: true }); }, { id: 2, name: 'Next', state: 'gone' }],
    ['has too many entries', (other) => {
      for (let index = 0; index <= watchLimits.entries; index += 1) writeFileSync(join(other, `${String(index)}.txt`), '');
    }, { id: 2, name: 'Next', state: 'too-many' }],
    ['is followed by a stop', () => { watch.stop(); }, null],
    ['is followed by another choice', () => watch.start(folder), { id: 3, name: 'Shots', state: 'watching' }],
  ])('names no folder to a request for a file of the one before, when the next folder %s', async (_name, change, after) => {
    write('a.png');
    time.hint();
    await time.pass(3000);
    const other = join(root, 'Next');
    mkdirSync(other);
    const read = holdNext(vi.mocked(open));
    const found = holdNext(vi.mocked(realpath));
    const asked = watch.next();
    await read.called;
    const opening = watch.start(other);
    await found.called;
    const changed = change(other);
    read.release();
    expect(await asked).toEqual({ folder: null, file: null });
    found.release();
    await Promise.all([opening, changed]);
    expect(await watch.next()).toEqual({ folder: after, file: null });
  });

  it('names no folder to a request for a file when the same folder is chosen again', async () => {
    write('a.png');
    time.hint();
    await time.pass(3000);
    const read = holdNext(vi.mocked(open));
    const asked = watch.next();
    await read.called;
    const opening = watch.start(folder);
    read.release();
    expect(await asked).toEqual({ folder: null, file: null });
    expect(await opening).toEqual({ id: 2, name: 'Shots', state: 'watching' });
  });

  it('keeps the files of the next folder for a later request when an old one waited behind a look without an answer', async () => {
    const dead = holdNext(vi.mocked(stat));
    const look = time.pass(watchLimits.gapMs);
    await dead.called;
    const asked = watch.next();
    watch.stop();
    const other = join(root, 'Next');
    mkdirSync(other);
    await watch.start(other);
    writeFileSync(join(other, 'b.png'), png());
    await time.pass(3000);
    expect(news).toBe(1);
    dead.release();
    await look;
    expect(await asked).toEqual({ folder: null, file: null });
    expect(await taken()).toEqual(['b.png']);
  });

  it('gives nothing after a stop', async () => {
    write('waits.png');
    time.hint();
    await time.pass(3000);
    watch.stop();
    expect(await watch.next()).toEqual({ folder: null, file: null });
    expect(await watch.refresh()).toEqual({ nothingNew: false });
    expect([time.open(), time.timers.size]).toEqual([0, 0]);
  });

  it('looks once more soon after the start, for a change before the first hint can come', async () => {
    await watch.start(folder);
    write('early.png');
    await time.pass(2 * watchLimits.gapMs);
    expect(await taken()).toEqual(['early.png']);
  });

  it('plans its looks with a timer that does not keep the app running', async () => {
    const start = vi.spyOn(globalThis, 'setTimeout');
    const real = createFolderWatch(() => undefined);
    try {
      await real.start(folder);
      expect(start.mock.results.map(({ value }) => (value as NodeJS.Timeout).hasRef())).toEqual([false]);
    } finally {
      real.stop();
      start.mockRestore();
    }
  });

  it('notices a change in a real folder with the watch and the clock of the system', async () => {
    let heard = (): void => undefined;
    const heardOnce = new Promise<void>((resolve) => { heard = resolve; });
    const real = createFolderWatch(() => { heard(); });
    try {
      await real.start(folder);
      write('real.png', png(9));
      await heardOnce;
      expect((await real.next()).file).toEqual({ name: 'real.png', bytes: png(9) });
    } finally {
      real.stop();
    }
  });
});
