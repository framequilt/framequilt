import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeFileAtomic } from '../../../src/main/atomic-write';
import { createSavedElementStore, savedElementLimits } from '../../../src/main/saved-elements';
import { savedElementSchema, type SavedElement } from '../../../src/shared/ipc';

vi.mock('../../../src/main/atomic-write', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/main/atomic-write')>();
  return { writeFileAtomic: vi.fn(actual.writeFileAtomic) };
});

const id = (index: number): string => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const base = { x: 10, y: 20, w: 300, h: 200, rotation: 15, opacity: 0.8, locked: false, hidden: false };
const star: SavedElement = { ...base, id: id(1), name: 'Star', type: 'shape', kind: 'star', fill: '#E8590C', starPoints: 7 };
const badge: SavedElement = { ...base, id: id(2), name: 'Rank', type: 'badge', badgeType: 'rank', value: { en: '#1' }, label: { en: 'in Games' }, colours: { background: '#3D5AFE', foreground: '#FFFFFF' }, variant: 'filled' };
const trophy: SavedElement = { ...base, id: id(3), name: 'Trophy', type: 'element', packId: 'app.framequilt.objects', elementId: 'trophy', tint: '#D9042980' };
const fileOf = (elements: unknown[], version: unknown = 1): string => JSON.stringify({ version, elements });

describe('saved elements', () => {
  let dir: string;
  let file: string;
  const names = async (): Promise<string[]> => {
    const list = await createSavedElementStore(file).list();
    return 'elements' in list ? list.elements.map((element) => element.name) : ['unreadable'];
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'framequilt-elements-'));
    file = join(dir, 'elements', 'mine.json');
    await mkdir(join(dir, 'elements'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('is empty without a file, and makes the folder for the first element', async () => {
    await rm(join(dir, 'elements'), { recursive: true });
    const store = createSavedElementStore(file);
    expect(await store.list()).toEqual({ elements: [], skipped: 0 });
    await store.save(star);
    expect(await names()).toEqual(['Star']);
  });

  it('keeps each element whole under a new id, newest first, in a file with a version', async () => {
    const store = createSavedElementStore(file);
    await Promise.all([star, badge, trophy].map((element) => store.save(element)));
    const written = JSON.parse(await readFile(file, 'utf8')) as { version: number; elements: SavedElement[] };
    expect(written.version).toBe(1);
    expect(written.elements).toEqual([trophy, badge, star].map((element) => ({ ...element, id: expect.not.stringMatching(element.id) as string })));
    expect(await createSavedElementStore(file).list()).toEqual({ elements: written.elements, skipped: 0 });
  });

  it('compiles the rules of an element when the first one is read, not when the app starts', async () => {
    await writeFile(file, fileOf([star]));
    vi.resetModules();
    const { ajv } = await import('../../../src/main/validation/layer-rules');
    const compile = vi.spyOn(ajv, 'compile');
    const store = (await import('../../../src/main/saved-elements')).createSavedElementStore(file);
    expect(compile).not.toHaveBeenCalledWith(savedElementSchema);
    expect(await store.list()).toEqual({ elements: [star], skipped: 0 });
    expect(compile).toHaveBeenCalledWith(savedElementSchema);
  });

  it('removes the one element with the id, and nothing for an id it does not hold', async () => {
    await writeFile(file, fileOf([star, badge, trophy]));
    const store = createSavedElementStore(file);
    expect(await store.remove(badge.id)).toEqual({ elements: [star, trophy], skipped: 0 });
    expect(await store.remove(badge.id)).toEqual({ elements: [star, trophy], skipped: 0 });
    expect(await names()).toEqual(['Star', 'Trophy']);
  });

  it('refuses an element past the count, and takes one again after a removal', async () => {
    await writeFile(file, fileOf(Array.from({ length: savedElementLimits.count }, (_, index) => ({ ...star, id: id(index) }))));
    const store = createSavedElementStore(file);
    const before = await readFile(file, 'utf8');
    expect(await store.save(badge)).toEqual({ refused: 'full' });
    expect(await readFile(file, 'utf8')).toBe(before);
    await store.remove(id(5));
    expect(await store.save(badge)).toMatchObject({ skipped: 0 });
  });

  it('refuses an element that would make the file too large', async () => {
    const long = Object.fromEntries(['en', 'fr', 'de', 'es', 'it', 'pt', 'nl', 'sv', 'da', 'fi', 'pl', 'cs', 'el', 'tr'].map((code) => [code, 'x'.repeat(20_000)]));
    const store = createSavedElementStore(file);
    for (let index = 0; index < 3; index += 1) expect(await store.save({ ...badge, value: long })).toMatchObject({ skipped: 0 });
    const before = await readFile(file, 'utf8');
    expect(await store.save({ ...badge, value: long })).toEqual({ refused: 'too-large' });
    expect(await readFile(file, 'utf8')).toBe(before);
  });

  it.each([
    ['an unknown field', { ...star, id: id(8), onClick: 'alert(1)' }],
    ['a wrong type', { ...star, id: id(8), x: '10' }],
    ['a name that is too long', { ...star, id: id(8), name: 'x'.repeat(201) }],
    ['a number out of range', { ...star, id: id(8), starPoints: 1000 }],
    ['a path for an object', { ...trophy, id: id(8), elementId: '../../secret' }],
    ['a web address for a pack', { ...trophy, id: id(8), packId: 'https://example.com/pack' }],
    ['a colour that is not one', { ...star, id: id(8), fill: 'url(#x)' }],
    ['another kind of layer', { ...base, id: id(9), name: 'Picture', type: 'image', asset: 'a'.repeat(64), fit: 'cover' }],
    ['an id used twice', { ...badge, id: star.id }],
    ['no element at all', null],
  ])('leaves out an entry with %s, counts it and keeps it in the file', async (_name, bad) => {
    await writeFile(file, fileOf([star, bad, trophy]));
    const store = createSavedElementStore(file);
    expect(await store.list()).toEqual({ elements: [star, trophy], skipped: 1 });
    expect(await store.save(badge)).toMatchObject({ skipped: 1 });
    expect((JSON.parse(await readFile(file, 'utf8')) as { elements: unknown[] }).elements).toContainEqual(bad);
  });

  it.each([
    ['is not JSON', '{ "version": 1, "elements": ['],
    ['has another version', fileOf([star], 2)],
    ['has no version', JSON.stringify({ elements: [star] })],
    ['is no list', JSON.stringify([star])],
    ['is larger than the cap', fileOf([star]) + ' '.repeat(savedElementLimits.bytes)],
  ])('reads nothing from a file that %s and never writes to it', async (_name, content) => {
    await writeFile(file, content);
    const store = createSavedElementStore(file);
    expect(await store.list()).toEqual({ unreadable: true });
    expect(await store.save(badge)).toEqual({ unreadable: true });
    expect(await store.remove(star.id)).toEqual({ unreadable: true });
    expect(await readFile(file, 'utf8')).toBe(content);
    expect(await readdir(join(dir, 'elements'))).toEqual(['mine.json']);
  });

  // Keys that are numbers, as only such an entry overflows the stack when it is written.
  const nested = (depth: number): string => `${'{"1":'.repeat(depth)}0${'}'.repeat(depth)}`;
  it('never writes to a file with an entry nested too deeply to be written back, and says that it cannot be read', async () => {
    const content = `{"version":1,"elements":[${JSON.stringify(star)},${nested(150_000)}]}`;
    await writeFile(file, content);
    const store = createSavedElementStore(file);
    expect(await store.save(badge)).toEqual({ unreadable: true });
    expect(await store.remove(star.id)).toEqual({ unreadable: true });
    expect(await store.list()).toEqual({ unreadable: true });
    expect(await readFile(file, 'utf8')).toBe(content);
  });

  it('keeps an entry that is nested a little deeper than an element as any other bad one', async () => {
    await writeFile(file, `{"version":1,"elements":[${JSON.stringify(star)},${nested(20)}]}`);
    const store = createSavedElementStore(file);
    expect(await store.save(badge)).toMatchObject({ skipped: 1 });
    expect(await readFile(file, 'utf8')).toContain(nested(20));
  });

  it('lists no more elements than the count when the file holds more, and keeps the rest in the file', async () => {
    const all = Array.from({ length: savedElementLimits.count + 1 }, (_, index) => ({ ...star, id: id(index) }));
    await writeFile(file, fileOf(all));
    const store = createSavedElementStore(file);
    expect(await store.list()).toEqual({ elements: all.slice(0, -1), skipped: 1 });
    expect(await store.remove(id(0))).toEqual({ elements: all.slice(1), skipped: 0 });
  });

  it.each<[string, (store: ReturnType<typeof createSavedElementStore>) => Promise<unknown>, string[]]>([
    ['save', (store) => store.save(star), ['Star', 'Trophy', 'Rank']],
    ['removal', (store) => store.remove(badge.id), ['Trophy']],
  ])('waits for a %s still being written, up to the flush limit', async (_name, change, left) => {
    await writeFile(file, fileOf([trophy, badge]));
    const store = createSavedElementStore(file);
    let finish = (): void => undefined;
    const held = new Promise<void>((resolve) => { finish = resolve; });
    const real = vi.mocked(writeFileAtomic).getMockImplementation();
    vi.mocked(writeFileAtomic).mockImplementationOnce(async (target, data) => {
      await held;
      await real?.(target, data);
    });
    void change(store);
    let flushed = false;
    const flush = store.flush(60_000).then(() => { flushed = true; });
    await store.flush(20);
    expect(flushed).toBe(false);
    finish();
    await flush;
    expect(await names()).toEqual(left);
  });

  it('writes the file atomically, and goes on after a write that failed', async () => {
    const store = createSavedElementStore(file);
    await store.save(star);
    vi.mocked(writeFileAtomic).mockRejectedValueOnce(new Error('disk full'));
    await expect(store.save(badge)).rejects.toThrow('disk full');
    expect(await names()).toEqual(['Star']);
    await store.save(trophy);
    expect(await names()).toEqual(['Trophy', 'Star']);
    expect(vi.mocked(writeFileAtomic).mock.calls.every(([target]) => target === file)).toBe(true);
  });
});
