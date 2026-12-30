import { describe, expect, it } from 'vitest';
import { heifIsWhole, imageSize, sniffFormat } from '../../../src/shared/image-bytes';

const ascii = (text: string): number[] => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
const u32be = (value: number): number[] => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const u16be = (value: number): number[] => [(value >>> 8) & 255, value & 255];
const bytes = (...parts: number[][]): Uint8Array => new Uint8Array(parts.flat());

const png = (width: number, height: number): Uint8Array =>
  bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], u32be(13), ascii('IHDR'), u32be(width), u32be(height), [8, 6, 0, 0, 0], u32be(0));

// Start of image, an APP0 segment, then a baseline frame header.
const jpeg = (width: number, height: number, frameMarker = 0xc0): Uint8Array =>
  bytes([0xff, 0xd8], [0xff, 0xe0], u16be(16), ascii('JFIF'), [0], new Array<number>(9).fill(0), [0xff, frameMarker], u16be(17), [8], u16be(height), u16be(width), [3]);

const riff = (chunk: string, body: number[]): Uint8Array => bytes(ascii('RIFF'), [0, 0, 0, 0], ascii('WEBP'), ascii(chunk), [body.length, 0, 0, 0], body);
const u24le = (value: number): number[] => [value & 255, (value >>> 8) & 255, (value >>> 16) & 255];

const box = (type: string, ...content: number[][]): number[] => {
  const body = content.flat();
  return [...u32be(body.length + 8), ...ascii(type), ...body];
};
const heif = (brands: string, ...sizes: [number, number][]): Uint8Array =>
  bytes(
    box('ftyp', ascii(brands.slice(0, 4)), u32be(0), ascii(brands.slice(4))),
    box('meta', u32be(0), box('hdlr', u32be(0), u32be(0), ascii('pict')), box('iprp', box('ipco', ...sizes.map(([w, h]) => box('ispe', u32be(0), u32be(w), u32be(h)))))),
    box('mdat', ascii('ispe'), u32be(0), u32be(4_000_000_000), u32be(4_000_000_000)),
  );

const avif = (...sizes: [number, number][]): Uint8Array => heif('avifmif1avif', ...sizes);

const svg = (body: string): string => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" height="10">${body}</svg>`;

describe('sniffFormat', () => {
  it.each([
    ['png', png(1, 1)],
    ['jpg', jpeg(1, 1)],
    ['webp', riff('VP8X', new Array<number>(10).fill(0))],
    ['avif', avif([1, 1])],
    ['svg', new TextEncoder().encode(`\uFEFF<?xml version="1.0"?>\n<!-- drawn by hand -->\n${svg('')}`)],
  ] as const)('reads %s from the bytes, whatever the file was called', (format, data) => {
    expect(sniffFormat(data)).toBe(format);
  });

  it.each(['heicmif1heic', 'mif1mif1heic', 'heixmif1heix', 'heimmif1heim', 'heismif1heis', 'msf1mif1hevc', 'msf1hevx', 'hevmmsf1', 'hevsmsf1'])('reads heic from the brands %s', (brands) => {
    expect(sniffFormat(heif(brands, [1, 1]))).toBe('heic');
  });

  it('reads avif from a file that lists brands of both', () => {
    expect(sniffFormat(heif('mif1heicavif', [1, 1]))).toBe('avif');
  });

  const text = (value: string): Uint8Array => new TextEncoder().encode(value);
  it.each([
    ['a root with a namespace prefix', text('<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="10" height="10"/>')],
    ['a root after a DOCTYPE with a long internal subset', text(`<!DOCTYPE svg [${'<!ENTITY e "x">'.repeat(2000)}]>\n${svg('')}`)],
    ['a root after a DOCTYPE and a comment', text(`<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><!-- a > b -->${svg('')}`)],
  ])('recognises an SVG with %s', (_name, data) => {
    expect(sniffFormat(data)).toBe('svg');
  });

  it.each([
    ['30 comments before an HTML root', text(`${'<!-- -->'.repeat(30)}<html>`)],
    ['200 comments and no root', text('<!---->'.repeat(200))],
    ['5,000 comments before an SVG root, past the part that is read', text(`${'<!-- a comment -->'.repeat(5000)}${svg('')}`)],
    ['a megabyte of <!', text('<!'.repeat(512 * 1024))],
    ['50 MB of <', new Uint8Array(50_000_000).fill(0x3c)],
    ['an unclosed comment', text(`<!-- ${'-'.repeat(100_000)}`)],
    ['SVG text in UTF-16', new Uint8Array([0xff, 0xfe, ...ascii(svg('')).flatMap((code) => [code, 0])])],
  ])('does not take %s for an image', (_name, data) => {
    expect(sniffFormat(data)).toBeNull();
  });

  it.each([
    ['GIF', bytes(ascii('GIF89a'), [1, 0, 1, 0])],
    ['an HTML page', new TextEncoder().encode('<html><body><svg></svg></body></html>')],
    ['empty bytes', new Uint8Array()],
    ['a HEIF file that names no codec', bytes(box('ftyp', ascii('mif1'), u32be(0), ascii('miaf')))],
    ['a video', bytes(box('ftyp', ascii('isom'), u32be(0), ascii('mp42')))],
  ])('refuses %s', (_name, data) => {
    expect(sniffFormat(data)).toBeNull();
  });
});

describe('imageSize', () => {
  it('reads PNG size from the header', () => {
    expect(imageSize(png(3840, 2160), 'png')).toEqual({ width: 3840, height: 2160 });
  });

  it.each([0xc0, 0xc2])('reads JPEG size from the frame header after other segments (marker %s)', (marker) => {
    expect(imageSize(jpeg(4032, 3024, marker), 'jpg')).toEqual({ width: 4032, height: 3024 });
  });

  it('skips the huffman table marker, which shares the frame marker range', () => {
    const table = bytes([0xff, 0xd8], [0xff, 0xc4], u16be(4), [0, 0], [...jpeg(640, 480)].slice(2));
    expect(imageSize(table, 'jpg')).toEqual({ width: 640, height: 480 });
  });

  it('reads all three WebP headers', () => {
    expect(imageSize(riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0x00, 0x0f, 0x70, 0x08]), 'webp')).toEqual({ width: 3840, height: 2160 });
    // Lossless: 14-bit width and height minus one, packed after the signature byte.
    const w = 3839;
    const h = 2159;
    const bits = w | (h << 14);
    expect(imageSize(riff('VP8L', [0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255]), 'webp')).toEqual({ width: 3840, height: 2160 });
    expect(imageSize(riff('VP8X', [0, 0, 0, 0, ...u24le(3839), ...u24le(2159)]), 'webp')).toEqual({ width: 3840, height: 2160 });
  });

  it('reads the largest AVIF item size from the property boxes and ignores look-alike bytes in the image data', () => {
    expect(imageSize(avif([512, 512], [3840, 2160]), 'avif')).toEqual({ width: 3840, height: 2160 });
  });

  it('reads the largest HEIC item size, so a picture made of tiles counts at its full size', () => {
    expect(imageSize(heif('heicmif1', [512, 512], [4032, 3024]), 'heic')).toEqual({ width: 4032, height: 3024 });
  });

  it.each([
    ['a cut-off PNG', 'png', png(10, 10).subarray(0, 20)],
    ['a JPEG without a frame header', 'jpg', bytes([0xff, 0xd8], [0xff, 0xd9])],
    ['an AVIF without item sizes', 'avif', avif()],
  ] as const)('returns null for %s', (_name, format, data) => {
    expect(imageSize(data, format)).toBeNull();
  });
});

describe('heifIsWhole', () => {
  const u64be = (value: number): number[] => [...u32be(Math.floor(value / 2 ** 32)), ...u32be(value % 2 ** 32)];
  type Item = { method?: number; base?: number; extents: [number, number][] };
  type Index = { version?: number; offsetSize?: number; lengthSize?: number; baseSize?: number; indexSize?: number; count?: number };
  const number = (value: number, size: number): number[] => (size === 8 ? u64be(value) : size === 4 ? u32be(value) : []);
  // The box that says where the data of each item lies.
  const iloc = (items: Item[], { version = 0, offsetSize = 4, lengthSize = 4, baseSize = 0, indexSize = 0, count = items.length }: Index = {}): number[] => {
    const wide = version === 2 ? u32be : u16be;
    return box(
      'iloc',
      [version, 0, 0, 0, (offsetSize << 4) | lengthSize, (baseSize << 4) | indexSize],
      wide(count),
      ...items.map(({ method = 0, base = 0, extents }, id) => [
        ...wide(id + 1),
        ...(version > 0 ? u16be(method) : []),
        ...u16be(0),
        ...number(base, baseSize),
        ...u16be(extents.length),
        ...extents.flatMap(([offset, length]) => [...(version > 0 ? number(1, indexSize) : []), ...number(offset, offsetSize), ...number(length, lengthSize)]),
      ]),
    );
  };
  // The index sits at the end of the file here, so what it says does not move the data; that starts at byte 24 and is ten bytes long.
  const ftyp = box('ftyp', ascii('heic'), u32be(0));
  const file = (...index: number[][]): Uint8Array => bytes(ftyp, box('mdat', new Array<number>(10).fill(1)), box('meta', u32be(0), ...index));
  const at = (offset: number, length: number): Item => ({ extents: [[offset, length]] });
  const size = file(iloc([at(0, 0)])).length;
  const openEnded = (base: number): Uint8Array => file(iloc([{ base, extents: [[0, 0]] }], { baseSize: 4, lengthSize: 0 }));

  it.each<[string, Uint8Array]>([
    ['one item', file(iloc([at(24, 10)]))],
    ['an item that ends with the file', file(iloc([at(24, size - 24)]))],
    ['more items and pieces', file(iloc([{ extents: [[24, 4], [28, 6]] }, at(24, 1)]))],
    ['numbers of 64 bits', file(iloc([at(24, 10)], { offsetSize: 8, lengthSize: 8 }))],
    ['a base that the offsets count from', file(iloc([{ base: 20, extents: [[4, 10]] }], { baseSize: 4 }))],
    ['a base and no offsets', file(iloc([{ base: 24, extents: [[0, 10]] }], { baseSize: 8, offsetSize: 0 }))],
    ['a length left out, for all that follows', file(iloc([at(24, 0)], { lengthSize: 0 }))],
    ['a length of zero, for all that follows', file(iloc([at(24, 0)]))],
    ['a length left out and a start at the last byte', openEnded(openEnded(0).length - 1)],
    ['version 1 with an extent index', file(iloc([at(24, 10)], { version: 1, indexSize: 4 }))],
    ['version 2', file(iloc([at(24, 10)], { version: 2 }))],
    ['an item in the data box of the index', file(iloc([{ method: 1, extents: [[2, 6]] }], { version: 1 }), box('idat', new Array<number>(8).fill(1)))],
    ['an item made of other items', file(iloc([{ method: 2, extents: [[0, 9999]] }, at(24, 10)], { version: 1 }))],
    ['an item without data', file(iloc([{ extents: [] }, at(24, 10)]))],
    ['a data box with a 64-bit size', bytes(ftyp, u32be(1), ascii('mdat'), u64be(26), new Array<number>(10).fill(1), box('meta', u32be(0), iloc([at(32, 10)])))],
    ['a last box that runs to the end', bytes(ftyp, box('meta', u32be(0), iloc([at(70, 2)])), u32be(0), ascii('mdat'), new Array<number>(20).fill(1))],
  ])('takes a file with %s', (_name, data) => {
    expect(heifIsWhole(data)).toBe(true);
  });

  it.each<[string, Uint8Array]>([
    ['a piece that ends one byte past the file', file(iloc([at(25, size - 24)]))],
    ['a second item past the end', file(iloc([at(24, 10), at(size + 100, 1)]))],
    ['a second piece past the end', file(iloc([{ extents: [[24, 4], [size + 100, 6]] }]))],
    ['a base that puts the piece past the end', file(iloc([{ base: size, extents: [[4, 10]] }], { baseSize: 4 }))],
    ['a 64-bit offset past the end', file(iloc([at(2 ** 33 + 24, 10)], { offsetSize: 8 }))],
    ['the largest 64-bit numbers', file(iloc([at(2 ** 52, 2 ** 52)], { offsetSize: 8, lengthSize: 8 }))],
    ['a length left out and a start at the end', openEnded(openEnded(0).length)],
    ['a length of zero, which stands for all that follows, and a start at the end', file(iloc([at(24, 10), at(file(iloc([at(24, 10), at(0, 0)])).length, 0)]))],
    ['a piece past the end of the data box of the index', file(iloc([{ method: 1, extents: [[2, 7]] }], { version: 1 }), box('idat', new Array<number>(8).fill(1)))],
    ['a piece in a data box that is not there', file(iloc([{ method: 1, extents: [[0, 1]] }], { version: 1 }))],
    ['fewer items than its index counts', file(iloc([at(24, 10)], { count: 2 }))],
    ['a count of items that no file holds', file(iloc([at(24, 10)], { version: 2, count: 4_294_967_295 }))],
    ['an unknown version of the index', file(iloc([at(24, 10)], { version: 3 }))],
    ['numbers of three bytes', file(iloc([at(24, 10)], { offsetSize: 3 }))],
    ['an empty index', file(box('iloc'))],
    ['no item in its index', file(iloc([]))],
    ['no index', file()],
    ['no boxes but the first', bytes(ftyp)],
    ['no bytes', new Uint8Array()],
  ])('refuses a file with %s', (_name, data) => {
    expect(heifIsWhole(data)).toBe(false);
  });

  it('stops at a number of pieces no picture has, though none takes up a byte', () => {
    // Without sizes a piece has no bytes, so the count alone is written.
    const items = Array.from({ length: 1000 }, (_, id) => [...u16be(id), 0, 0, 0xff, 0xff]);
    const index = box('iloc', [0, 0, 0, 0, 0, 0], u16be(items.length), ...items);
    expect(heifIsWhole(file(index))).toBe(false);
  });
});
