import type { FileHandle } from 'node:fs/promises';
import { promisify } from 'node:util';
import { crc32, inflateRaw } from 'node:zlib';
import { Refusal, type ProjectFileLimits } from './format';

const inflate = promisify(inflateRaw);

const signatures = { local: 0x04034b50, directory: 0x02014b50, end: 0x06054b50, end64: 0x06064b50, locator64: 0x07064b50 };
const sizes = { local: 30, directory: 46, end: 22, end64: 56, locator64: 20 };
// Stands in a 32-bit field for a value that the ZIP64 record holds.
const in64 = 0xffffffff;
const maxComment = 0xffff;

type Entry = {
  name: string;
  deflated: boolean;
  crc: number;
  packedBytes: number;
  bytes: number;
  offset: number;
  /** Where the next entry or the directory starts. */
  end: number;
};

export type Archive = {
  /** The size an entry declares, which `read` holds it to; null when there is no such entry. */
  entry: (name: string) => { bytes: number; deflated: boolean } | null;
  /** The bytes of an entry that `entry` knows, at most `limits[limit]` of them. */
  read: (name: string, limit: keyof ProjectFileLimits) => Promise<Uint8Array<ArrayBuffer>>;
};

const notAZip = (): Refusal => new Refusal({ code: 'not-a-zip' });

const readAt = async (handle: FileHandle, offset: number, length: number): Promise<Buffer<ArrayBuffer>> => {
  const bytes = Buffer.alloc(length);
  for (let done = 0; done < length; ) {
    const { bytesRead } = await handle.read(bytes, done, length - done, offset + done);
    if (bytesRead === 0) throw notAZip();
    done += bytesRead;
  }
  return bytes;
};

const u64 = (bytes: Buffer, at: number): number => {
  if (at + 8 > bytes.length) throw notAZip();
  const value = Number(bytes.readBigUInt64LE(at));
  if (!Number.isSafeInteger(value)) throw notAZip();
  return value;
};

type Directory = { offset: number; length: number; count: number };

const findDirectory = async (handle: FileHandle, fileBytes: number): Promise<Directory> => {
  const tail = Math.min(fileBytes, sizes.end + maxComment + sizes.locator64);
  const bytes = await readAt(handle, fileBytes - tail, tail);
  let at = tail - sizes.end;
  while (at >= 0 && !(bytes.readUInt32LE(at) === signatures.end && at + sizes.end + bytes.readUInt16LE(at + 20) === tail)) at -= 1;
  if (at < 0) throw notAZip();

  const end = fileBytes - tail + at;
  const plain = { count: bytes.readUInt16LE(at + 10), length: bytes.readUInt32LE(at + 12), offset: bytes.readUInt32LE(at + 16) };
  if (plain.count !== 0xffff && plain.length !== in64 && plain.offset !== in64) {
    if (plain.offset + plain.length !== end) throw notAZip();
    return plain;
  }
  const locator = at - sizes.locator64;
  if (locator < 0 || bytes.readUInt32LE(locator) !== signatures.locator64) throw notAZip();
  const offset64 = u64(bytes, locator + 8);
  if (offset64 + sizes.end64 > end - sizes.locator64) throw notAZip();
  const record = await readAt(handle, offset64, sizes.end64);
  const wide = { count: u64(record, 32), length: u64(record, 40), offset: u64(record, 48) };
  if (record.readUInt32LE(0) !== signatures.end64 || wide.offset + wide.length !== offset64) throw notAZip();
  return wide;
};

// The ZIP64 record holds only the values whose 32-bit field is full, always in this order.
const widen = (extra: Buffer, fields: [bytes: number, packedBytes: number, offset: number]): [number, number, number] => {
  if (!fields.includes(in64)) return fields;
  for (let at = 0; at + 4 <= extra.length; at += 4 + extra.readUInt16LE(at + 2)) {
    if (extra.readUInt16LE(at) !== 1) continue;
    const record = extra.subarray(at + 4, at + 4 + extra.readUInt16LE(at + 2));
    let next = 0;
    const wide = (field: number): number => (field === in64 ? u64(record, 8 * next++) : field);
    return [wide(fields[0]), wide(fields[1]), wide(fields[2])];
  }
  throw notAZip();
};

const parseDirectory = (bytes: Buffer, { count, offset: directoryStart }: Directory, limits: ProjectFileLimits): Map<string, Entry> => {
  const entries = new Map<string, Entry>();
  let at = 0;
  while (at < bytes.length) {
    if (at + sizes.directory > bytes.length || bytes.readUInt32LE(at) !== signatures.directory) throw notAZip();
    if (entries.size === limits.entries) throw new Refusal({ code: 'limit', limit: 'entries' });
    const nameEnd = at + sizes.directory + bytes.readUInt16LE(at + 28);
    const extraEnd = nameEnd + bytes.readUInt16LE(at + 30);
    const next = extraEnd + bytes.readUInt16LE(at + 32);
    if (next > bytes.length) throw notAZip();
    // Latin-1 keeps every byte apart, so two names are equal only when their bytes are.
    const name = bytes.toString('latin1', at + sizes.directory, nameEnd);
    // Bit 0 marks an encrypted entry, bit 13 an encrypted directory.
    if (bytes.readUInt16LE(at + 8) & 0x2001) throw new Refusal({ code: 'encrypted' });
    const method = bytes.readUInt16LE(at + 10);
    if (method !== 0 && method !== 8) throw new Refusal({ code: 'unsupported-method' });
    if (entries.has(name)) throw new Refusal({ code: 'duplicate-entry' });
    const [size, packedBytes, offset] = widen(bytes.subarray(nameEnd, extraEnd), [bytes.readUInt32LE(at + 24), bytes.readUInt32LE(at + 20), bytes.readUInt32LE(at + 42)]);
    entries.set(name, { name, deflated: method === 8, crc: bytes.readUInt32LE(at + 16), packedBytes, bytes: size, offset, end: directoryStart });
    at = next;
  }
  if (entries.size !== count) throw notAZip();

  // Entries that share data would let a small file stand for a huge one.
  const inOrder = [...entries.values()].sort((a, b) => a.offset - b.offset);
  for (const [index, entry] of inOrder.entries()) {
    entry.end = inOrder[index + 1]?.offset ?? directoryStart;
    if (entry.offset + sizes.local + entry.name.length + entry.packedBytes > entry.end) throw notAZip();
  }
  return entries;
};

/** Reads the directory only. Nothing an archive holds is ever used as a path. */
export const openArchive = async (handle: FileHandle, limits: ProjectFileLimits): Promise<Archive> => {
  const { size: fileBytes } = await handle.stat();
  if (fileBytes > limits.fileBytes) throw new Refusal({ code: 'limit', limit: 'fileBytes' });
  if (fileBytes < sizes.end) throw notAZip();
  const directory = await findDirectory(handle, fileBytes);
  if (directory.count > limits.entries) throw new Refusal({ code: 'limit', limit: 'entries' });
  if (directory.length > limits.directoryBytes) throw new Refusal({ code: 'limit', limit: 'directoryBytes' });
  const entries = parseDirectory(await readAt(handle, directory.offset, directory.length), directory, limits);

  const read = async (entry: Entry, limit: keyof ProjectFileLimits): Promise<Uint8Array<ArrayBuffer>> => {
    // Packed data past the limit is refused too, so a small entry with long padding takes no memory.
    if (Math.max(entry.bytes, entry.packedBytes) > limits[limit]) throw new Refusal({ code: 'limit', limit });
    const damaged = new Refusal({ code: 'damaged-entry', entry: entry.name });
    const head = await readAt(handle, entry.offset, sizes.local + entry.name.length);
    const start = entry.offset + head.length + head.readUInt16LE(28);
    const sameName = head.readUInt16LE(26) === entry.name.length && head.toString('latin1', sizes.local) === entry.name;
    if (head.readUInt32LE(0) !== signatures.local || !sameName || start + entry.packedBytes > entry.end) throw damaged;
    const packed = await readAt(handle, start, entry.packedBytes);
    // zlib stops at the declared size, which is within the limit, and takes no cap of 0.
    const bytes = entry.deflated
      ? await inflate(packed, { maxOutputLength: Math.max(1, entry.bytes) }).catch(() => {
          throw damaged;
        })
      : packed;
    if (bytes.length !== entry.bytes || crc32(bytes) !== entry.crc) throw damaged;
    return bytes;
  };

  return {
    entry: (name) => entries.get(name) ?? null,
    read: async (name, limit) => {
      const entry = entries.get(name);
      if (!entry) throw new Refusal({ code: 'missing-entry', entry: name });
      return read(entry, limit);
    },
  };
};
