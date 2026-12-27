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
  const parts = [Buffer.from(signature), chunk('IHDR', header), chunk('IDAT', await deflateAsync(rows, { chunkSize: outputChunkBytes })), chunk('IEND', new Uint8Array())];
  const png = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    png.set(part, at);
    at += part.length;
  }
  return png;
};
