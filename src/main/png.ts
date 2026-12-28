import { promisify } from 'node:util';
import { crc32, deflate } from 'node:zlib';

const deflateAsync = promisify(deflate);
const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// Rows converted between two turns of the event loop: about a quarter of a million pixels, a millisecond or two.
const rowsPerTurn = 64;
// zlib's default 16 KB output pieces come from the allocator's small-block zone, which keeps their pages after they are freed.
const outputChunkBytes = 8 * 1024 * 1024;

const chunk = (type: string, data: Uint8Array): Buffer => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(data, crc32(head.subarray(4))), 0);
  return Buffer.concat([head, data, crc]);
};

const join = (parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const png = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    png.set(part, at);
    at += part.length;
  }
  return png;
};

// The chunks up to the end chunk, each with its length, type and CRC; null if one does not fit in the file or the end is missing.
const readChunks = (png: Uint8Array): { type: string; bytes: Uint8Array }[] | null => {
  if (signature.some((byte, at) => png[at] !== byte)) return null;
  const file = Buffer.from(png.buffer, png.byteOffset, png.byteLength);
  const found: { type: string; bytes: Uint8Array }[] = [];
  for (let at = 8; at + 12 <= file.length; ) {
    const end = at + 12 + file.readUInt32BE(at);
    if (end > file.length) return null;
    const type = file.toString('latin1', at + 4, at + 8);
    found.push({ type, bytes: png.subarray(at, end) });
    if (type === 'IEND') return end === at + 12 ? found : null;
    at = end;
  }
  return null;
};

// A colour profile is not among them: its text can name a device. The pixels must be sRGB, which a PNG without a profile is read as.
const pictureChunks = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'cHRM']);

/** An sRGB PNG with nothing but its pixels, transparency and colour space; null if its chunks are broken. */
export const withoutMetadata = (png: Uint8Array): Uint8Array<ArrayBuffer> | null => {
  const chunks = readChunks(png);
  return chunks && join([new Uint8Array(signature), ...chunks.filter(({ type }) => pictureChunks.has(type)).map(({ bytes }) => bytes)]);
};

/** The EXIF orientation of a PNG, 1 to 8; 1, which is upright, if it has none that can be read. */
export const exifOrientation = (png: Uint8Array): number => {
  const exif = readChunks(png)?.find(({ type }) => type === 'eXIf')?.bytes.subarray(8, -4);
  if (!exif || exif.length < 8) return 1;
  const view = new DataView(exif.buffer, exif.byteOffset, exif.byteLength);
  const little = exif[0] === 0x49;
  const fields = view.getUint32(4, little);
  if (fields + 2 > exif.length) return 1;
  for (let field = fields + 2, left = view.getUint16(fields, little); left > 0 && field + 12 <= exif.length; field += 12, left -= 1) {
    if (view.getUint16(field, little) !== 0x0112) continue;
    const value = view.getUint16(field + 8, little);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
};

/** Writes premultiplied BGRA pixels, the layout of a captured page on desktop, as an 8-bit RGBA PNG; null if no pixel is visible. */
export const encodePng = async (bgra: Uint8Array, width: number, height: number): Promise<Uint8Array<ArrayBuffer> | null> => {
  const stride = width * 4;
  let visible = false;
  // Each row starts with its filter type; 0 leaves the bytes as they are.
  const rows = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    if (y > 0 && y % rowsPerTurn === 0) await new Promise((resolve) => setImmediate(resolve));
    for (let from = y * stride, to = y * (stride + 1) + 1, end = from + stride; from < end; from += 4, to += 4) {
      const alpha = bgra[from + 3] ?? 0;
      const scale = alpha === 0 ? 0 : 255 / alpha;
      rows[to] = Math.min(255, Math.round((bgra[from + 2] ?? 0) * scale));
      rows[to + 1] = Math.min(255, Math.round((bgra[from + 1] ?? 0) * scale));
      rows[to + 2] = Math.min(255, Math.round((bgra[from] ?? 0) * scale));
      rows[to + 3] = alpha;
      visible ||= alpha > 0;
    }
  }
  if (!visible) return null;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return join([Buffer.from(signature), chunk('IHDR', header), chunk('IDAT', await deflateAsync(rows, { chunkSize: outputChunkBytes })), chunk('IEND', new Uint8Array())]);
};
