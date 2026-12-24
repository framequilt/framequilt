import { unzlibSync } from 'fflate';

export type PngInfo = { width: number; height: number; bitDepth: number; colourType: number; srgb: boolean };
export type Rgb = { width: number; height: number; pixels: Uint8Array };

const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const chunks = (png: Buffer): { type: string; data: Buffer }[] => {
  if (!png.subarray(0, 8).equals(signature)) throw new Error('Not a PNG file');
  const found: { type: string; data: Buffer }[] = [];
  for (let offset = 8; offset + 8 <= png.length; offset += 12 + png.readUInt32BE(offset)) {
    const length = png.readUInt32BE(offset);
    found.push({ type: png.toString('latin1', offset + 4, offset + 8), data: png.subarray(offset + 8, offset + 8 + length) });
  }
  return found;
};

export const readInfo = (png: Buffer): PngInfo => {
  const all = chunks(png);
  const header = all[0]?.type === 'IHDR' ? all[0].data : undefined;
  if (!header) throw new Error('PNG has no IHDR first');
  return {
    width: header.readUInt32BE(0),
    height: header.readUInt32BE(4),
    bitDepth: header.readUInt8(8),
    colourType: header.readUInt8(9),
    srgb: all.some((chunk) => chunk.type === 'sRGB'),
  };
};

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

// Decodes 8-bit RGB without interlacing, the only format the encoder writes.
export const readRgb = (png: Buffer): Rgb => {
  const { width, height, bitDepth, colourType } = readInfo(png);
  if (bitDepth !== 8 || colourType !== 2) throw new Error('Only 8-bit RGB PNGs are decoded');
  const raw = unzlibSync(Buffer.concat(chunks(png).flatMap((chunk) => (chunk.type === 'IDAT' ? [chunk.data] : []))));
  const row = width * 3;
  const pixels = new Uint8Array(row * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (row + 1)] ?? 0;
    const at = y * row;
    for (let i = 0; i < row; i += 1) {
      const value = raw[y * (row + 1) + 1 + i] ?? 0;
      const left = i >= 3 ? (pixels[at + i - 3] ?? 0) : 0;
      const up = y > 0 ? (pixels[at - row + i] ?? 0) : 0;
      const upLeft = y > 0 && i >= 3 ? (pixels[at - row + i - 3] ?? 0) : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter];
      if (predicted === undefined) throw new Error(`Unknown PNG filter ${String(filter)}`);
      pixels[at + i] = (value + predicted) & 0xff;
    }
  }
  return { width, height, pixels };
};

const linear = Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const labF = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);

// sRGB to CIE L*a*b* with the D65 white point.
const lab = (r: number, g: number, b: number): [number, number, number] => {
  const [lr, lg, lb] = [linear[r] ?? 0, linear[g] ?? 0, linear[b] ?? 0];
  const x = labF((0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047);
  const y = labF(0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb);
  const z = labF((0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};

export const deltaE = (one: readonly [number, number, number], two: readonly [number, number, number]): number => {
  const [l1, a1, b1] = lab(...one);
  const [l2, a2, b2] = lab(...two);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
};

/** Counts pixels whose CIE76 colour distance exceeds `threshold`; `diff` is RGBA, the expected image faded with differing pixels in red. */
export const compareRgb = (actual: Rgb, expected: Rgb, threshold: number): { different: number; diff: Uint8ClampedArray } => {
  const diff = new Uint8ClampedArray(actual.width * actual.height * 4);
  let different = 0;
  for (let p = 0; p < actual.width * actual.height; p += 1) {
    const one = [actual.pixels[p * 3] ?? 0, actual.pixels[p * 3 + 1] ?? 0, actual.pixels[p * 3 + 2] ?? 0] as const;
    const two = [expected.pixels[p * 3] ?? 0, expected.pixels[p * 3 + 1] ?? 0, expected.pixels[p * 3 + 2] ?? 0] as const;
    const differs = (one[0] !== two[0] || one[1] !== two[1] || one[2] !== two[2]) && deltaE(one, two) > threshold;
    if (differs) different += 1;
    const grey = 191 + (two[0] + two[1] + two[2]) / 12;
    diff.set(differs ? [255, 0, 0, 255] : [grey, grey, grey, 255], p * 4);
  }
  return { different, diff };
};
