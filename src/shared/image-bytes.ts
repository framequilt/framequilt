import { svgRootTag } from './svg-root';

export type ImageFormat = 'png' | 'jpg' | 'webp' | 'avif';
export type PixelSize = { width: number; height: number };

// An 8K frame (7680 x 4320) fits; a decoded image stays under 160 MB.
export const assetLimits = { fileBytes: 50 * 1024 * 1024, pixels: 40_000_000, side: 16_384 } as const;

export const fitsPixelCap = ({ width, height }: PixelSize): boolean =>
  width <= assetLimits.side && height <= assetLimits.side && width * height <= assetLimits.pixels;

const startsWith = (bytes: Uint8Array, at: number, text: string): boolean => {
  for (let i = 0; i < text.length; i += 1) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
};
const u16be = (bytes: Uint8Array, at: number): number => ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
const u16le = (bytes: Uint8Array, at: number): number => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
const u24le = (bytes: Uint8Array, at: number): number => u16le(bytes, at) | ((bytes[at + 2] ?? 0) << 16);
const u32be = (bytes: Uint8Array, at: number): number => ((u16be(bytes, at) << 16) | u16be(bytes, at + 2)) >>> 0;

type Box = { type: string; start: number; end: number };

// Real files hold a handful of boxes at each level, a dozen brands and a few dozen JPEG segments before the frame header. The caps
// keep each walk short on a file made of millions of empty boxes, brands or segments.
const maxBoxes = 1024;
const maxBrands = 64;
const maxSegments = 4096;

// ISO base media boxes between `from` and `to`; 64-bit and to-the-end sizes are not used by the boxes read here.
const boxes = (bytes: Uint8Array, from: number, to: number): Box[] => {
  const found: Box[] = [];
  for (let at = from; at + 8 <= to && found.length < maxBoxes; ) {
    const size = u32be(bytes, at);
    if (size < 8 || at + size > to) break;
    found.push({ type: String.fromCharCode(...bytes.subarray(at + 4, at + 8)), start: at + 8, end: at + size });
    at += size;
  }
  return found;
};

// The brands of HEVC-coded files: single pictures (hei.) and sequences (hev.), of which the decoder gives the first picture.
const heicBrands = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs']);

// AVIF and HEIC share their container; the brands tell which codec it holds. A file that names no codec is neither.
const heifFormat = (bytes: Uint8Array): 'avif' | 'heic' | null => {
  const ftyp = boxes(bytes, 0, bytes.length)[0];
  if (ftyp?.type !== 'ftyp') return null;
  const end = Math.min(ftyp.end, ftyp.start + 4 * maxBrands);
  let heic = false;
  for (let at = ftyp.start; at + 4 <= end; at += 4) {
    const brand = String.fromCharCode(...bytes.subarray(at, at + 4));
    if (brand === 'avif' || brand === 'avis') return 'avif';
    heic ||= heicBrands.has(brand);
  }
  return heic ? 'heic' : null;
};

/** The image format the bytes are in, read from their content; 'svg' and 'heic' become a PNG before they are added; null for any other content. */
export const sniffFormat = (bytes: Uint8Array): ImageFormat | 'svg' | 'heic' | null => {
  if (startsWith(bytes, 0, '\x89PNG\r\n\x1a\n')) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (startsWith(bytes, 0, 'RIFF') && startsWith(bytes, 8, 'WEBP')) return 'webp';
  return heifFormat(bytes) ?? (svgRootTag(bytes) === null ? null : 'svg');
};

const jpegSize = (bytes: Uint8Array): PixelSize | null => {
  for (let at = 2, step = 0; at + 9 < bytes.length && step < maxSegments; step += 1) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // C4, C8 and CC are tables and an extension, not frame headers.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: u16be(bytes, at + 7), height: u16be(bytes, at + 5) };
    at += marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8) ? 2 : 2 + u16be(bytes, at + 2);
  }
  return null;
};

const webpSize = (bytes: Uint8Array): PixelSize | null => {
  if (startsWith(bytes, 12, 'VP8 ') && bytes.length >= 30) return { width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff };
  if (startsWith(bytes, 12, 'VP8L') && bytes.length >= 25) {
    const bits = (u16le(bytes, 21) | (u16le(bytes, 23) << 16)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (startsWith(bytes, 12, 'VP8X') && bytes.length >= 30) return { width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 };
  return null;
};

// The largest item size in meta > iprp > ipco, so a grid image counts at its full size, not its tile size.
const heifSize = (bytes: Uint8Array): PixelSize | null => {
  const child = (parent: Box | undefined, type: string, skip = 0): Box | undefined =>
    parent && boxes(bytes, parent.start + skip, parent.end).find((candidate) => candidate.type === type);
  const meta = boxes(bytes, 0, bytes.length).find((candidate) => candidate.type === 'meta');
  // meta is a full box: four bytes of version and flags come before its children.
  const ipco = child(child(meta, 'iprp', 4), 'ipco');
  const sizes = ipco ? boxes(bytes, ipco.start, ipco.end).filter((candidate) => candidate.type === 'ispe' && candidate.end - candidate.start >= 12) : [];
  const largest = sizes.map((ispe) => ({ width: u32be(bytes, ispe.start + 4), height: u32be(bytes, ispe.start + 8) })).sort((a, b) => b.width * b.height - a.width * a.height)[0];
  return largest ?? null;
};

/** Pixel size from the file header, read without decoding; null when the header cannot be read. */
export const imageSize = (bytes: Uint8Array, format: ImageFormat | 'heic'): PixelSize | null => {
  switch (format) {
    case 'png':
      return bytes.length >= 24 && startsWith(bytes, 12, 'IHDR') ? { width: u32be(bytes, 16), height: u32be(bytes, 20) } : null;
    case 'jpg':
      return jpegSize(bytes);
    case 'webp':
      return webpSize(bytes);
    case 'avif':
    case 'heic':
      return heifSize(bytes);
  }
};
