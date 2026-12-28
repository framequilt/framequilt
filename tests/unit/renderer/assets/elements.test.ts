import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { elementPack, elementUrl } from '../../../../src/renderer/assets/elements/elements';
import rawPack from '../../../../src/renderer/assets/elements/pack.json';
import { imageSize } from '../../../../src/shared/image-bytes';
import { searchElements } from '../../../../src/shared/elements/search';
import { validateElementFiles, validateElementPack } from '../../../../src/shared/elements/validate';

const packDir = join(import.meta.dirname, '../../../../src/renderer/assets/elements');
const artDir = join(packDir, '../../../../art/elements');
const images = readdirSync(packDir).filter((name) => !['pack.json', 'elements.ts'].includes(name));
const files = new Map(images.map((name) => [name, new Uint8Array(readFileSync(join(packDir, name)))]));

describe('bundled element pack', () => {
  it('is a valid pack that states every field', () => {
    expect(validateElementPack(rawPack)).toEqual({ ok: true, value: rawPack });
  });

  it('holds at least 60 elements in at least 8 categories, each with 3 to 8 tags', () => {
    expect(elementPack.elements.length).toBeGreaterThanOrEqual(60);
    expect(new Set(elementPack.elements.map(({ category }) => category)).size).toBeGreaterThanOrEqual(8);
    for (const { tags } of elementPack.elements) {
      expect(tags.length).toBeGreaterThanOrEqual(3);
      expect(new Set(tags).size).toBeLessThanOrEqual(8);
      expect(new Set(tags).size).toBe(tags.length);
    }
    expect(new Set(elementPack.elements.map(({ name }) => name)).size).toBe(elementPack.elements.length);
  });

  it('names every image in its folder exactly once, and each is a valid image', () => {
    expect(elementPack.elements.map(({ file }) => file).toSorted()).toEqual(images.toSorted());
    expect(validateElementFiles(elementPack, files)).toEqual([]);
  });

  it.each([
    ['hearts', 'heart'],
    ['coins', 'coin'],
    ['gifts', 'gift'],
    ['checkmark', 'check'],
    ['lightbulb', 'light-bulb'],
    ['lock', 'lock'],
    ['cart', 'shopping-bag'],
    ['dollar', 'coin'],
    ['circle', 'sphere'],
    ['3d', 'cube'],
    ['favorite', 'star'],
    ['stats', 'bar-chart'],
    ['leaves', 'leaf'],
    ['fitness', 'stopwatch'],
    ['free', 'gift'],
    ['art', 'pencil'],
    ['art', 'picture'],
    ['house', 'key'],
    ['house plant', 'potted-plant'],
  ])('is found by what a person types: %s', (query, id) => {
    expect(searchElements(elementPack.elements, query).map((element) => element.id)).toContain(id);
  });

  it('holds the bytes that were drawn, so a damaged file that still decodes is found', () => {
    const listed = readFileSync(join(artDir, 'sha256.txt'), 'utf8').trimEnd().split('\n');
    expect([...files].map(([name, bytes]) => `${createHash('sha256').update(bytes).digest('hex')}  ${name}`).toSorted()).toEqual(listed.toSorted());
  });

  it('is drawn 1024 pixels square and stays under 8 MB together', () => {
    for (const bytes of files.values()) expect(imageSize(bytes, 'webp')).toEqual({ width: 1024, height: 1024 });
    expect([...files.values()].reduce((sum, bytes) => sum + bytes.length, 0)).toBeLessThan(8_000_000);
  });

  it('has a source for every element, and no source without one', () => {
    const sources = readdirSync(artDir).filter((name) => !['lib.glsl', 'trace.glsl', 'sha256.txt'].includes(name));
    expect(sources.toSorted()).toEqual(elementPack.elements.map(({ id }) => `${id}.glsl`).toSorted());
  });

  it('knows where the app finds each file', () => {
    for (const { file } of elementPack.elements) expect(elementUrl(file)).toContain(file);
    expect(elementUrl('no-such-file.webp')).toBeUndefined();
  });
});
