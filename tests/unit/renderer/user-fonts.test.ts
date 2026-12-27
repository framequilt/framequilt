import { describe, expect, it } from 'vitest';
import { createFontStore, fontFileLimit, sniffFont, userFontId, type FontLoader } from '../../../src/renderer/user-fonts';

const bytes = (...values: number[]): Uint8Array<ArrayBuffer> => new Uint8Array(values);
const ascii = (text: string, tail = 16): Uint8Array<ArrayBuffer> => bytes(...new TextEncoder().encode(text), ...new Array<number>(tail).fill(1));

describe('sniffFont', () => {
  it.each<[string, Uint8Array<ArrayBuffer>, string | null]>([
    ['TrueType', bytes(0, 1, 0, 0, 0, 9), 'ttf'],
    ['TrueType with the Apple tag', ascii('true'), 'ttf'],
    ['OpenType with outlines', ascii('OTTO'), 'otf'],
    ['WOFF', ascii('wOFF'), 'woff'],
    ['WOFF2', ascii('wOF2'), 'woff2'],
    ['an empty file', bytes(), null],
    ['a file cut inside its tag', bytes(0, 1, 0), null],
    ['a font collection', ascii('ttcf'), null],
    ['a PNG named like a font', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), null],
    ['plain text', ascii('hello world'), null],
  ])('reads %s', (_name, data, expected) => {
    expect(sniffFont(data)).toBe(expected);
  });
});

describe('createFontStore', () => {
  const woff2 = ascii('wOF2');
  const loader = (calls: string[], fails = false): FontLoader => (family) => {
    calls.push(family);
    return fails ? Promise.reject(new Error('refused')) : Promise.resolve();
  };

  it('loads a font under an id made from the hash of its bytes and gives a font asset', async () => {
    const calls: string[] = [];
    const store = createFontStore(loader(calls));
    const added = await store.add(woff2);
    if (!added.ok) throw new Error(added.error);
    expect(added.asset).toEqual({ sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown, ext: 'woff2', kind: 'font' });
    expect(calls).toEqual([userFontId(added.asset.sha256)]);
    await expect(store.provide(userFontId(added.asset.sha256))).resolves.toBe(true);
    expect(store.bytes(added.asset.sha256)).toEqual(woff2);
  });

  it('gives one font for the same bytes twice and loads it once', async () => {
    const calls: string[] = [];
    const store = createFontStore(loader(calls));
    const [first, second] = await Promise.all([store.add(woff2), store.add(woff2.slice())]);
    expect(first).toEqual(second);
    expect(calls).toHaveLength(1);
  });

  it.each<[string, Uint8Array<ArrayBuffer>, string]>([
    ['bytes that are not a font', ascii('GIF89a'), 'not-a-font'],
    ['an empty file', bytes(), 'not-a-font'],
    ['a file over the size limit', new Uint8Array(fontFileLimit + 1), 'file-too-large'],
  ])('refuses %s without loading it', async (_name, data, error) => {
    const calls: string[] = [];
    await expect(createFontStore(loader(calls)).add(data)).resolves.toEqual({ ok: false, error });
    expect(calls).toEqual([]);
  });

  it('refuses a font the platform cannot load, and does not provide it', async () => {
    const store = createFontStore(loader([], true));
    await expect(store.add(woff2)).resolves.toEqual({ ok: false, error: 'unreadable' });
    await expect(store.provide(userFontId('0'.repeat(64)))).resolves.toBe(false);
  });

  it('provides nothing for an id it has not loaded', async () => {
    await expect(createFontStore(loader([])).provide('inter')).resolves.toBe(false);
  });
});
