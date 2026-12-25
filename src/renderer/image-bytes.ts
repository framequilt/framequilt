export type ImageFormat = 'png' | 'jpg' | 'webp' | 'avif';
export type PixelSize = { width: number; height: number };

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

const isAvif = (bytes: Uint8Array): boolean => {
  const ftyp = boxes(bytes, 0, bytes.length)[0];
  if (ftyp?.type !== 'ftyp') return false;
  const end = Math.min(ftyp.end, ftyp.start + 4 * maxBrands);
  for (let at = ftyp.start; at + 4 <= end; at += 4) if (startsWith(bytes, at, 'avif') || startsWith(bytes, at, 'avis')) return true;
  return false;
};

// Only this much is read; an SVG whose root starts later is not recognised and is refused as an unknown format instead.
const svgPrefixBytes = 64 * 1024;
const spaces = new Set([' ', '\t', '\r', '\n']);

// Skips an XML declaration, comments and a DOCTYPE, then reads the root element's local name. Every search starts where the last one
// ended, so the scan is linear in the prefix.
const looksLikeSvg = (bytes: Uint8Array): boolean => {
  // latin1 gives one character per byte, which is all an ASCII markup scan needs.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, svgPrefixBytes));
  let at = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const skipTo = (from: number, end: string): number => {
    const found = head.indexOf(end, from);
    return found < 0 ? -1 : found + end.length;
  };
  while (at >= 0 && at < head.length) {
    if (spaces.has(head.charAt(at))) at += 1;
    else if (head.startsWith('<?', at)) at = skipTo(at + 2, '?>');
    else if (head.startsWith('<!--', at)) at = skipTo(at + 4, '-->');
    else if (head.startsWith('<!DOCTYPE', at)) {
      const close = head.indexOf('>', at);
      // An internal subset in brackets may hold '>', so a DOCTYPE with one ends at the first '>' after its ']'.
      const subset = close < 0 ? -1 : head.slice(at, close).indexOf('[');
      const afterSubset = subset < 0 ? at : skipTo(at + subset, ']');
      at = close < 0 || afterSubset < 0 ? -1 : skipTo(afterSubset, '>');
    } else if (head.startsWith('<', at)) {
      // A root name with a prefix is a few dozen characters at most.
      const limit = Math.min(head.length, at + 128);
      let end = at + 1;
      while (end < limit && !spaces.has(head.charAt(end)) && head.charAt(end) !== '>' && head.charAt(end) !== '/') end += 1;
      const name = head.slice(at + 1, end);
      return name.slice(name.lastIndexOf(':') + 1) === 'svg';
    } else return false;
  }
  return false;
};

/** The image format the bytes are in, read from their content; 'svg' for an SVG, which is recognised only to be refused; null for any other content. */
export const sniffFormat = (bytes: Uint8Array): ImageFormat | 'svg' | null => {
  if (startsWith(bytes, 0, '\x89PNG\r\n\x1a\n')) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (startsWith(bytes, 0, 'RIFF') && startsWith(bytes, 8, 'WEBP')) return 'webp';
  if (isAvif(bytes)) return 'avif';
  return looksLikeSvg(bytes) ? 'svg' : null;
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
const avifSize = (bytes: Uint8Array): PixelSize | null => {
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
export const imageSize = (bytes: Uint8Array, format: ImageFormat): PixelSize | null => {
  switch (format) {
    case 'png':
      return bytes.length >= 24 && startsWith(bytes, 12, 'IHDR') ? { width: u32be(bytes, 16), height: u32be(bytes, 20) } : null;
    case 'jpg':
      return jpegSize(bytes);
    case 'webp':
      return webpSize(bytes);
    case 'avif':
      return avifSize(bytes);
  }
};
