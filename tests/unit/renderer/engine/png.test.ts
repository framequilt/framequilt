import { unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { encodePng } from '../../../../src/renderer/engine/png';

type Chunk = { type: string; data: Uint8Array };

const signature = [137, 80, 78, 71, 13, 10, 26, 10];

const readChunks = (png: Uint8Array): Chunk[] => {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const chunks: Chunk[] = [];
  for (let offset = 8; offset < png.length; ) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
    chunks.push({ type, data: png.subarray(offset + 8, offset + 8 + length) });
    offset += 12 + length;
  }
  return chunks;
};

// A 2 x 2 image: opaque red, half-transparent green, fully transparent, opaque white.
const image = {
  width: 2,
  height: 2,
  data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 128, 9, 9, 9, 0, 255, 255, 255, 255]),
};
const background = { r: 0, g: 0, b: 100 };

describe('encodePng', () => {
  it('starts with the PNG signature and writes IHDR, sRGB, IDAT and IEND only', () => {
    const png = encodePng(image, background);
    expect([...png.subarray(0, 8)]).toEqual(signature);
    expect(readChunks(png).map((chunk) => chunk.type)).toEqual(['IHDR', 'sRGB', 'IDAT', 'IEND']);
  });

  it('declares the size, bit depth 8 and colour type 2 in IHDR', () => {
    const header = readChunks(encodePng({ width: 3, height: 5, data: new Uint8ClampedArray(60) }, background))[0]?.data ?? new Uint8Array();
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    expect({ width: view.getUint32(0), height: view.getUint32(4), depth: header[8], colourType: header[9], interlace: header[12] }).toEqual({
      width: 3,
      height: 5,
      depth: 8,
      colourType: 2,
      interlace: 0,
    });
  });

  it('stores RGB pixels composited on the background colour', () => {
    const idat = readChunks(encodePng(image, background)).find((chunk) => chunk.type === 'IDAT')?.data ?? new Uint8Array();
    const raw = unzlibSync(idat);
    // Each row is one filter byte and 3 bytes per pixel; undo the Up filter.
    const rows = [raw.subarray(0, 7), raw.subarray(7, 14)];
    const first = [...(rows[0] ?? [])].slice(1);
    const second = [...(rows[1] ?? [])].slice(1).map((value, i) => (value + (first[i] ?? 0)) % 256);
    expect([...first, ...second]).toEqual([255, 0, 0, 0, 128, 50, 0, 0, 100, 255, 255, 255]);
  });

  it('writes a valid checksum for every chunk', () => {
    const png = encodePng(image, background);
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    const crcTable = Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    const crc = (bytes: Uint8Array): number => {
      let c = 0xffffffff;
      for (const byte of bytes) c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    for (let offset = 8; offset < png.length; ) {
      const length = view.getUint32(offset);
      expect(view.getUint32(offset + 8 + length)).toBe(crc(png.subarray(offset + 4, offset + 8 + length)));
      offset += 12 + length;
    }
  });

  it('gives identical bytes for the same input', () => {
    expect(encodePng(image, background)).toEqual(encodePng(image, background));
  });
});
