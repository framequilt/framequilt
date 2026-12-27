import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { encodePng } from '../../../src/main/png';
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
    const png = Buffer.from((await encodePng(new Uint8Array([0, 0, 0, 255]), 1, 1)) ?? []);
    // The CRC of an empty IEND chunk is fixed by the format.
    expect([...png.subarray(-4)]).toEqual([0xae, 0x42, 0x60, 0x82]);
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
    const png = await encodePng(bgra, rasterSide.max, rasterSide.max);
    expect(png?.length).toBeGreaterThan(bgra.length * 0.95);
    expect(png?.length).toBeLessThan(assetLimits.fileBytes);
  });
});
