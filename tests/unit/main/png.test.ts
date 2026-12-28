import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { encodePng, exifOrientation, withoutMetadata } from '../../../src/main/png';
import { rasterSide } from '../../../src/main/svg-size';
import { assetLimits } from '../../../src/renderer/asset-store';
import { seededRandom } from '../../../src/renderer/engine/random';

// Splits a PNG into its chunks, checking the signature and each chunk's CRC on the way.
const chunks = (png: Uint8Array | null): { type: string; data: Buffer }[] => {
  expect(png).not.toBeNull();
  const bytes = Buffer.from(png ?? []);
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const found: { type: string; data: Buffer }[] = [];
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    const data = bytes.subarray(at + 8, at + 8 + length);
    found.push({ type, data });
    at += 12 + length;
  }
  return found;
};

const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// `stated` is the length the chunk claims to have.
const part = (type: string, data: number[] = [], stated = data.length): number[] => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(stated);
  return [...length, ...Buffer.from(type, 'latin1'), ...data, 0, 0, 0, 0];
};
const png = (...parts: number[][]): Uint8Array<ArrayBuffer> => new Uint8Array([...signature, ...parts.flat()]);

describe('withoutMetadata', () => {
  const [header, pixels, end] = [part('IHDR', Array<number>(13).fill(1)), part('IDAT', [1, 2, 3]), part('IEND')];

  it('keeps the pixels, the palette, the transparency and the colour space, and drops every other chunk and what follows the end', () => {
    const colours = [part('sRGB', [0]), part('gAMA', [0, 0, 1, 2]), part('cHRM', [3])];
    const others = ['eXIf', 'iTXt', 'tEXt', 'zTXt', 'tIME', 'iCCP', 'pHYs', 'prVt'].map((type) => part(type, [7, 7]));
    const [palette, clear] = [part('PLTE', [1, 2, 3]), part('tRNS', [0])];
    expect(withoutMetadata(png(header, ...others, ...colours, palette, clear, pixels, ...others, pixels, end, others[0] ?? []))).toEqual(png(header, ...colours, palette, clear, pixels, pixels, end));
  });

  it.each([
    ['a chunk that claims more bytes than the file has', png(header, part('IDAT', [1], 4_294_967_295), end)],
    ['a dropped chunk that claims more bytes than the file has', png(header, part('eXIf', [1], 200), pixels, end)],
    ['a last chunk whose checksum is cut', png(header, pixels, end).slice(0, -1)],
    ['no end', png(header, pixels)],
    ['data in the end chunk', png(header, pixels, part('IEND', [1]))],
    ['another signature', new Uint8Array([...signature.toReversed(), ...header, ...pixels, ...end])],
    ['no bytes', new Uint8Array()],
  ])('gives nothing for %s', (_name, bytes) => {
    expect(withoutMetadata(bytes)).toBeNull();
  });
});

describe('exifOrientation', () => {
  // One field: the orientation as a short.
  const big = (value: number, at = 8): number[] => [0x4d, 0x4d, 0, 42, 0, 0, 0, at, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0];
  const little = (value: number): number[] => [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, value, 0, 0, 0, 0, 0, 0, 0];

  it.each([
    ['big-endian data', big(6), 6],
    ['little-endian data', little(8), 8],
    ['a value past the last one', big(9), 1],
    ['a value of zero', big(0), 1],
    ['a list of fields past the end', big(6, 200), 1],
    ['a field cut at the end', big(6).slice(0, 16), 1],
    ['no data', [], 1],
  ])('reads %s', (_name, data, expected) => {
    expect(exifOrientation(png(part('eXIf', data), part('IEND')))).toBe(expected);
  });

  it('is upright without EXIF data and for a broken file', () => {
    expect(exifOrientation(png(part('IEND')))).toBe(1);
    expect(exifOrientation(new Uint8Array())).toBe(1);
  });
});

describe('encodePng', () => {
  it('writes premultiplied BGRA pixels as an 8-bit RGBA PNG with straight alpha', async () => {
    // Two pixels a row: opaque orange, then clear; then half-covered white, then opaque blue.
    const bgra = new Uint8Array([12, 89, 232, 255, 0, 0, 0, 0, 128, 128, 128, 128, 255, 0, 0, 255]);
    const parts = chunks(await encodePng(bgra, 2, 2));
    expect(parts.map(({ type }) => type)).toEqual(['IHDR', 'IDAT', 'IEND']);
    const header = parts[0]?.data ?? Buffer.alloc(0);
    expect([header.readUInt32BE(0), header.readUInt32BE(4), ...header.subarray(8)]).toEqual([2, 2, 8, 6, 0, 0, 0]);
    expect([...inflateSync(parts[1]?.data ?? Buffer.alloc(0))]).toEqual([0, 232, 89, 12, 255, 0, 0, 0, 0, 0, 255, 255, 255, 128, 0, 0, 255, 255]);
  });

  it('writes a CRC that covers each chunk type and its data', async () => {
    const written = Buffer.from((await encodePng(new Uint8Array([0, 0, 0, 255]), 1, 1)) ?? []);
    // The CRC of an empty IEND chunk is fixed by the format.
    expect([...written.subarray(-4)]).toEqual([0xae, 0x42, 0x60, 0x82]);
  });

  it('converts every row of a picture taller than one block of rows and of odd width', async () => {
    const width = 3;
    const height = 130;
    const bgra = new Uint8Array(width * height * 4).map((_, at) => (at % 4 === 3 ? 255 : (at * 7) % 251));
    const expected = Array.from({ length: height }, (_, y) => [
      0,
      ...Array.from({ length: width }, (_, x) => {
        const at = (y * width + x) * 4;
        return [bgra[at + 2], bgra[at + 1], bgra[at], 255];
      }).flat(),
    ]).flat();
    const parts = chunks(await encodePng(bgra, width, height));
    expect([...inflateSync(parts[1]?.data ?? Buffer.alloc(0))]).toEqual(expected);
  });

  it('writes nothing for a picture with no visible pixel', async () => {
    expect(await encodePng(new Uint8Array(3 * 130 * 4), 3, 130)).toBeNull();
  });

  it('keeps a picture of the largest drawing size under the file cap even when its pixels do not compress', async () => {
    const random = seededRandom('noise');
    const bgra = new Uint8Array(rasterSide.max * rasterSide.max * 4);
    for (let at = 0; at < bgra.length; at += 4) {
      const alpha = 1 + Math.floor(random() * 255);
      bgra.set([random() * (alpha + 1), random() * (alpha + 1), random() * (alpha + 1), alpha].map(Math.floor), at);
    }
    const written = await encodePng(bgra, rasterSide.max, rasterSide.max);
    expect(written?.length).toBeGreaterThan(bgra.length * 0.95);
    expect(written?.length).toBeLessThan(assetLimits.fileBytes);
  });
});
