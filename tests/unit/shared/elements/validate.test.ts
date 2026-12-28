import { describe, expect, it } from 'vitest';
import { elementFileProblem, elementLimits, maxProblems, validateElementFiles, validateElementPack } from '../../../../src/shared/elements/validate';

type Mutable = Record<string, unknown>;

const element = (extra: Mutable = {}): Mutable => ({ id: 'buoy', file: 'images/buoy.png', name: 'Buoy', category: 'Harbour', tags: ['sea', 'float'], ...extra });
const pack = (extra: Mutable = {}): Mutable => ({ id: 'com.example.harbour', name: 'Harbour', version: '1.0.0', license: 'CC0-1.0', elements: [element()], ...extra });
const withElement = (extra: Mutable): Mutable => pack({ elements: [element(extra)] });

const errorsOf = (raw: unknown): string[] => {
  const result = validateElementPack(raw);
  return result.ok ? [] : result.errors;
};

const u32be = (value: number): number[] => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const png = (width: number, height: number, length = 33): Uint8Array => {
  const bytes = new Uint8Array(length);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32be(13), 0x49, 0x48, 0x44, 0x52, ...u32be(width), ...u32be(height), 8, 6, 0, 0, 0]);
  return bytes;
};
const text = (value: string): Uint8Array => new TextEncoder().encode(value);
// A lossless WebP header: 14 bits each of width - 1 and height - 1.
const webp = (width: number, height: number): Uint8Array => {
  const bits = ((width - 1) | ((height - 1) << 14)) >>> 0;
  return new Uint8Array([...text('RIFF'), 0, 0, 0, 0, ...text('WEBPVP8L'), 0, 0, 0, 0, 0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, bits >>> 24, 0, 0, 0, 0, 0]);
};

describe('validateElementPack', () => {
  it('keeps a full pack as it is', () => {
    const full = pack({ author: { name: 'Ada', url: 'https://example.com/ada' } });
    expect(validateElementPack(full)).toEqual({ ok: true, value: full });
  });

  it('accepts a pack with only the required fields and fills in the rest', () => {
    const minimal = { id: 'harbour', name: 'Harbour', version: '1.0.0', license: 'MIT', elements: [{ id: 'buoy', file: 'buoy.webp' }] };
    expect(validateElementPack(minimal)).toEqual({ ok: true, value: { ...minimal, elements: [{ id: 'buoy', file: 'buoy.webp', name: 'buoy', category: 'other', tags: [] }] } });
  });

  it.each<[string, unknown, string]>([
    ['a value that is not an object', 'elements', 'the pack is not an object'],
    ['a list', [], 'the pack is not an object'],
    ['an extra field on the pack', pack({ script: 'run()' }), 'script: not a field of a pack'],
    ['an extra field on an element', withElement({ onload: 'run()' }), 'elements 1 onload: not a field of an element'],
    ['an extra field on the author', pack({ author: { name: 'Ada', email: 'x' } }), 'author email: not a field of an author'],
    ['an author that is not an object', pack({ author: 'Ada' }), 'author: not an object'],
    ['an author address that is not https', pack({ author: { url: 'javascript:alert(1)' } }), 'author url: not an https address'],
    ['a missing licence', pack({ license: undefined }), 'license: missing'],
    ['a pack id with a slash', pack({ id: '../x' }), 'id: not allowed'],
    ['a version that is not semantic', pack({ version: '1.0' }), 'version: not allowed'],
    ['a licence that is not an expression', pack({ license: 'MIT Apache' }), 'license: not a licence expression'],
    ['elements that are not a list', pack({ elements: {} }), 'elements: not a list'],
    ['an empty pack', pack({ elements: [] }), 'elements: 1 to 256 are allowed'],
    ['an element that is not an object', pack({ elements: [null] }), 'elements 1: not an object'],
    ['an element without an id', withElement({ id: undefined }), 'elements 1 id: missing'],
    ['an element without a file', withElement({ file: undefined }), 'elements 1 file: missing'],
    ['an id with capitals', withElement({ id: 'Buoy' }), 'elements 1 id: not allowed'],
    ['a name that is not text', withElement({ name: 7 }), 'elements 1 name: not text'],
    ['tags that are not a list', withElement({ tags: 'sea' }), 'elements 1 tags: not a list'],
    ['two elements of one id', pack({ elements: [element(), element()] }), 'elements 2 id: used twice'],
  ])('refuses %s', (_name, raw, reason) => {
    expect(errorsOf(raw)).toEqual([reason]);
  });

  it('lists a stated number of problems and says that more were left out', () => {
    const extra = (count: number): Mutable => pack(Object.fromEntries(Array.from({ length: count }, (_, i) => [`x${String(i)}`, 1])));
    expect(errorsOf(extra(maxProblems))).toHaveLength(maxProblems);
    const many = errorsOf(extra(300_000));
    expect(many).toHaveLength(maxProblems + 1);
    expect(many.slice(-2)).toEqual([`x${String(maxProblems - 1)}: not a field of a pack`, 'more problems were left out']);
    const elements = Array.from({ length: elementLimits.elements }, (_, i) => element({ id: `e${String(i)}`, file: 'buoy.svg' }));
    expect(errorsOf(pack({ elements }))).toHaveLength(maxProblems + 1);
  });

  const freeText: [string, (value: string) => Mutable][] = [
    ['pack name', (value) => pack({ name: value })],
    ['author name', (value) => pack({ author: { name: value } })],
    ['name', (value) => withElement({ name: value })],
    ['category', (value) => withElement({ category: value })],
    ['tag', (value) => withElement({ tags: ['sea', value] })],
  ];

  it.each(freeText.flatMap(([field, make]) => ['<b>x</b>', 'a\u0007b', 'https://example.com', 'example.com', '', 'x'.repeat(61)].map((value) => [JSON.stringify(value.slice(0, 20)), field, make(value)] as const)))(
    'refuses the text %s as a %s',
    (_value, _field, raw) => {
      expect(errorsOf(raw)).toHaveLength(1);
    },
  );

  it.each(freeText.flatMap(([field, make]) => ['Rose/Gold', 'Bouée', 'फ़ोन', 'x'.repeat(60)].map((value) => [value.slice(0, 20), field, make(value)] as const)))('accepts the text %s as a %s', (_value, _field, raw) => {
    expect(errorsOf(raw)).toEqual([]);
  });

  it('takes as many elements and tags as the caps allow, and no more', () => {
    const elements = (count: number): Mutable => pack({ elements: Array.from({ length: count }, (_, i) => element({ id: `e${String(i)}` })) });
    const tags = (count: number): Mutable => withElement({ tags: Array.from({ length: count }, (_, i) => `t${String(i)}`) });
    expect(errorsOf(elements(elementLimits.elements))).toEqual([]);
    expect(errorsOf(elements(elementLimits.elements + 1))).toEqual(['elements: 1 to 256 are allowed']);
    expect(errorsOf(tags(elementLimits.tags))).toEqual([]);
    expect(errorsOf(tags(elementLimits.tags + 1))).toEqual(['elements 1 tags: at most 16 are allowed']);
  });

  it.each([
    ['../buoy.png', 'leaves the pack'],
    ['images/../../buoy.png', 'leaves the pack'],
    ['/buoy.png', 'not a relative path'],
    ['C:/buoy.png', 'holds a scheme or drive'],
    ['https://example.com/buoy.png', 'holds a scheme or drive'],
    ['data:image/png,x.png', 'holds a scheme or drive'],
    ['images\\buoy.png', 'holds a backslash'],
    ['.hidden/buoy.png', 'holds a hidden segment'],
    ['./buoy.png', 'holds a hidden segment'],
    ['images//buoy.png', 'holds an empty segment'],
    ['%2e%2e/buoy.png', 'holds a percent sign'],
    ['buoy%00.png', 'holds a percent sign'],
    ['images./buoy.png', 'holds a segment that ends in a dot or a space'],
    ['images /buoy.png', 'holds a segment that ends in a dot or a space'],
    ['images/buoy.png ', 'holds a segment that ends in a dot or a space'],
    ...['CON', 'prn', 'Aux', 'NUL', 'COM1', 'com9', 'LPT1', 'lpt9', 'COM¹', 'com²', 'COM³', 'LPT¹', 'lpt²', 'LPT³', 'CONIN$', 'conout$'].map((name) => [`${name}.png`, 'holds a name that Windows reserves']),
    ['aux/buoy.png', 'holds a name that Windows reserves'],
    ['images/con.old.png', 'holds a name that Windows reserves'],
    ['buoy\u0000.png', 'holds a character that is not allowed'],
    ['<buoy>.png', 'holds a character that is not allowed'],
    ['buoy.svg', 'not a PNG or WebP file name'],
    ['buoy.html', 'not a PNG or WebP file name'],
    ['buoy.png.js', 'not a PNG or WebP file name'],
    ['buoy', 'not a PNG or WebP file name'],
    ['', 'must be 1 to 200 characters long'],
    [`${'x'.repeat(197)}.png`, 'must be 1 to 200 characters long'],
  ])('refuses the file %j', (file, reason) => {
    expect(errorsOf(withElement({ file }))).toEqual([`elements 1 file: ${reason}`]);
  });

  it.each(['buoy.webp', 'a/b/c/buoy.png', 'Red buoy (2).PNG', 'bouée.png', 'v1..2.png', 'console.png', 'com10.png', 'com0/lpt.png', 'my con.png', `${'x'.repeat(196)}.png`])('accepts the file %s', (file) => {
    expect(errorsOf(withElement({ file }))).toEqual([]);
  });
});

describe('elementFileProblem', () => {
  it.each([
    ['a PNG', 'a.png', png(64, 32)],
    ['a WebP', 'a.webp', webp(64, 32)],
    ['a PNG at the side limit', 'a.png', png(elementLimits.side, elementLimits.side)],
    ['a WebP at the side limit', 'a.webp', webp(elementLimits.side, 1)],
    ['a PNG at the byte limit', 'a.png', png(64, 64, elementLimits.fileBytes)],
  ])('accepts %s', (_name, file, bytes) => {
    expect(elementFileProblem(file, bytes)).toBeNull();
  });

  it.each([
    ['a PNG named as a WebP', 'a.webp', png(64, 32), 'not what its name says'],
    ['a WebP named as a PNG', 'a.png', webp(64, 32), 'not what its name says'],
    ['an SVG named as a PNG', 'a.png', text('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'not what its name says'],
    ['a page named as a PNG', 'a.png', text('<!doctype html><script>run()</script>'), 'not what its name says'],
    ['an empty file', 'a.png', new Uint8Array(), 'not what its name says'],
    ['a PNG cut off in its header', 'a.png', png(64, 32).subarray(0, 20), 'its size cannot be read'],
    ['a PNG without width', 'a.png', png(0, 32), 'its size cannot be read'],
    ['a side over the limit', 'a.png', png(elementLimits.side + 1, 32), 'more than 2048 pixels on a side'],
    ['more bytes than the limit', 'a.png', png(64, 64, elementLimits.fileBytes + 1), 'larger than 4 MB'],
  ])('refuses %s', (_name, file, bytes, reason) => {
    expect(elementFileProblem(file, bytes)).toBe(reason);
  });
});

describe('validateElementFiles', () => {
  const packOf = (count: number) => {
    const result = validateElementPack(pack({ elements: Array.from({ length: count }, (_, i) => element({ id: `e${String(i)}`, file: `e${String(i)}.png` })) }));
    if (!result.ok) throw new Error(result.errors.join());
    return result.value;
  };

  it('names each file that is missing or refused', () => {
    expect(validateElementFiles(packOf(3), new Map([['e0.png', png(8, 8)], ['e1.png', webp(8, 8)]]))).toEqual(['e1.png: not what its name says', 'e2.png: missing']);
  });

  it('takes a pack up to the total size and refuses one byte more', () => {
    const count = elementLimits.packBytes / elementLimits.fileBytes;
    const files = new Map(Array.from({ length: count }, (_, i) => [`e${String(i)}.png`, png(8, 8, elementLimits.fileBytes)]));
    expect(validateElementFiles(packOf(count), files)).toEqual([]);
    files.set('extra.png', png(8, 8));
    expect(validateElementFiles(packOf(count), files)).toEqual(['the files are larger than 64 MB together']);
  });
});
