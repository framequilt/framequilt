import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeFileAtomic } from '../../../src/main/atomic-write';
import { createHandler } from '../../../src/main/ipc';
import { createSettingsStore, defaultSettings, type SettingsStore } from '../../../src/main/settings';

vi.mock('../../../src/main/atomic-write', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/main/atomic-write')>();
  return { writeFileAtomic: vi.fn(actual.writeFileAtomic) };
});

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

describe('settings store', () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'framequilt-settings-'));
    file = join(dir, 'settings.json');
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('uses defaults when there is no settings file', async () => {
    const store = await createSettingsStore(file);
    expect(store.get()).toEqual({ appearance: 'system', language: 'en' });
    expect(defaultSettings).toEqual({ appearance: 'system', language: 'en' });
  });

  it('persists a change that a new store reads back', async () => {
    const store = await createSettingsStore(file);
    const window = { x: 10, y: 20, width: 1200, height: 800, maximized: false };
    expect(await store.set({ appearance: 'dark', window })).toEqual({ appearance: 'dark', language: 'en', window });
    expect((await createSettingsStore(file)).get()).toEqual({ appearance: 'dark', language: 'en', window });
  });

  it('keeps both changes when two updates overlap', async () => {
    const store = await createSettingsStore(file);
    await Promise.all([store.set({ appearance: 'light' }), store.set({ language: 'fr' })]);
    expect((await createSettingsStore(file)).get()).toEqual({ appearance: 'light', language: 'fr' });
  });

  it.each([
    ['does not parse', '{ not json'],
    ['does not validate', JSON.stringify({ appearance: 'purple' })],
    ['names a language that Intl does not take', JSON.stringify({ appearance: 'dark', language: 'abcd' })],
  ])('backs up a file that %s and starts from defaults', async (_name, content) => {
    await writeFile(file, content);
    const store = await createSettingsStore(file);
    expect(store.get()).toEqual(defaultSettings);
    expect(await readFile(`${file}.bak`, 'utf8')).toBe(content);
  });

  it.each([
    ['the file cannot be read', async () => mkdir(file)],
    [
      'the backup cannot be written',
      async () => {
        await writeFile(file, '{ not json');
        await mkdir(join(`${file}.bak`, 'occupied'), { recursive: true });
      },
    ],
  ])('starts from defaults in memory and leaves the file alone when %s', async (_name, arrange) => {
    await arrange();
    const before = await stat(file);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = await createSettingsStore(file);
    expect(store.get()).toEqual(defaultSettings);
    expect(logged).toHaveBeenCalled();
    expect(await store.set({ appearance: 'dark' })).toEqual({ appearance: 'dark', language: 'en' });
    expect(store.get()).toEqual({ appearance: 'dark', language: 'en' });
    expect((await stat(file)).mtimeMs).toBe(before.mtimeMs);
    expect((await stat(file)).isDirectory()).toBe(before.isDirectory());
  });

  it('starts from defaults and leaves the file alone when the read takes too long, also once it answers', async () => {
    const saved = JSON.stringify({ appearance: 'dark', language: 'fr' });
    await writeFile(file, saved);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let answer: (text: string) => void = () => undefined;
    vi.mocked(readFile).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    let store: SettingsStore | undefined;
    void createSettingsStore(file).then((made) => {
      store = made;
    });
    await vi.advanceTimersByTimeAsync(9999);
    expect(store).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(store?.get()).toEqual(defaultSettings);
    expect(logged).toHaveBeenCalled();
    answer(saved);
    await vi.advanceTimersByTimeAsync(0);
    expect(await store?.set({ appearance: 'light' })).toEqual({ appearance: 'light', language: 'en' });
    expect(await readFile(file, 'utf8')).toBe(saved);
  });

  it('stops waiting for a write that never settles once the flush limit passes', async () => {
    const store = await createSettingsStore(file);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.mocked(writeFileAtomic).mockReturnValueOnce(new Promise(() => undefined));
    void store.set({ appearance: 'dark' });
    let flushed = false;
    void store.flush(2000).then(() => {
      flushed = true;
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect(flushed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(flushed).toBe(true);
  });

  describe('through settings:set', () => {
    it.each([
      ['an invalid value', { appearance: 'purple' }],
      ['an unknown key', { theme: 'dark' }],
      ['a malformed window', { window: { x: 0, y: 0, width: 'wide', height: 700, maximized: false } }],
      ['more than 12 recent colours', { recentColours: Array.from({ length: 13 }, (_, i) => `#0000${i.toString(16).padStart(2, '0')}`) }],
      ['a recent colour that is not hex', { recentColours: ['red'] }],
      ['more than 6 recent fonts', { recentFonts: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }],
      ['a recent font id with a path in it', { recentFonts: ['../inter'] }],
    ])('rejects %s and keeps the stored settings', async (_name, payload) => {
      const store = await createSettingsStore(file);
      const set = createHandler('settings:set', (patch) => store.set(patch));
      const result = await set(payload);
      expect(result).toMatchObject({ ok: false, error: { code: 'invalid-payload' } });
      expect(store.get()).toEqual(defaultSettings);
    });

    it('stores recent colours and fonts', async () => {
      const store = await createSettingsStore(file);
      const set = createHandler('settings:set', (patch) => store.set(patch));
      const recents = { recentColours: ['#3D5AFE', '#16181D80'], recentFonts: ['fraunces', 'inter'] };
      expect(await set(recents)).toEqual({ ok: true, value: { ...defaultSettings, ...recents } });
    });
  });
});
