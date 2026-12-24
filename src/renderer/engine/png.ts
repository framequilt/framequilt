import { zlibSync } from 'fflate';
import type { Rgb } from '../../shared/colour';

/** Same shape as `ImageData`: RGBA, 4 bytes per pixel, rows top to bottom. */
export type RgbaImage = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

const crc32 = (bytes: Uint8Array): number => {
  let c = 0xffffffff;
  for (const byte of bytes) c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const bytes = new Uint8Array(12 + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) bytes[4 + i] = type.charCodeAt(i);
  bytes.set(data, 8);
  view.setUint32(8 + data.length, crc32(bytes.subarray(4, 8 + data.length)));
  return bytes;
};

const filterUp = 2;

/** Encodes 8-bit RGB (colour type 2): alpha is removed by compositing each pixel on `background`. */
export const encodePng = ({ width, height, data }: RgbaImage, background: Rgb): Uint8Array => {
  const stride = width * 3 + 1;
  const rgb = new Uint8Array(width * 3);
  const previous = new Uint8Array(width * 3);
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const source = (y * width + x) * 4;
      const alpha = data[source + 3] ?? 255;
      for (let c = 0; c < 3; c += 1) {
        const back = c === 0 ? background.r : c === 1 ? background.g : background.b;
        rgb[x * 3 + c] = Math.floor(((data[source + c] ?? 0) * alpha + back * (255 - alpha) + 127) / 255);
      }
    }
    raw[y * stride] = filterUp;
    for (let i = 0; i < rgb.length; i += 1) raw[y * stride + 1 + i] = ((rgb[i] ?? 0) - (previous[i] ?? 0)) & 0xff;
    previous.set(rgb);
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  // Fixed level and memory so the output never depends on fflate's size-based defaults.
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('sRGB', new Uint8Array([0])),
    chunk('IDAT', zlibSync(raw, { level: 6, mem: 8 })),
    chunk('IEND', new Uint8Array()),
  ];
  const png = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
};
