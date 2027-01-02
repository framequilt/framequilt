import { crc32, deflateRawSync } from 'node:zlib';

/** One entry of a hand-made archive. Every field but the name and the data has the honest value unless it is given. */
export type RawEntry = {
  /** Each character is one byte. */
  name: string;
  data: Uint8Array;
  method?: number;
  flags?: number;
  crc?: number;
  declaredBytes?: number;
  localName?: string;
  /** Points the directory at another place in the file. */
  offset?: number;
  /** Moves the sizes and the offset of the directory into a ZIP64 record. */
  zip64?: boolean;
};

const u16 = (value: number): Buffer => {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16LE(value);
  return bytes;
};
const u32 = (value: number): Buffer => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
};
const u64 = (value: number): Buffer => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
};

/** What the directory says of each entry, and where the entry itself says something else. `time` is the two MS-DOS fields, date first. */
export const rawEntries = (bytes: Buffer): { name: string; method: number; time: number; localMethod: number; localTime: number }[] => {
  const end = bytes.length - 22;
  const entries = [];
  for (let at = bytes.readUInt32LE(end + 16); at < end; at += 46 + bytes.readUInt16LE(at + 28) + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32)) {
    const local = bytes.readUInt32LE(at + 42);
    entries.push({
      name: bytes.toString('latin1', at + 46, at + 46 + bytes.readUInt16LE(at + 28)),
      method: bytes.readUInt16LE(at + 10),
      time: bytes.readUInt32LE(at + 12),
      localMethod: bytes.readUInt16LE(local + 8),
      localTime: bytes.readUInt32LE(local + 10),
    });
  }
  return entries;
};

/** Writes an archive without any check, so names, sizes and flags that no archive tool would write can be made. */
export const rawZip = (entries: readonly RawEntry[], { count = entries.length, zip64 = false, comment = '' } = {}): Buffer => {
  const body: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const entry of entries) {
    const method = entry.method ?? 0;
    const packed = method === 8 ? deflateRawSync(entry.data) : Buffer.from(entry.data);
    const name = Buffer.from(entry.name, 'latin1');
    const localName = Buffer.from(entry.localName ?? entry.name, 'latin1');
    const head = Buffer.concat([u16(entry.flags ?? 0), u16(method), u32(0x21), u32(entry.crc ?? crc32(entry.data))]);
    const size = entry.declaredBytes ?? entry.data.length;
    const offset = entry.offset ?? at;
    const local = Buffer.concat([u32(0x04034b50), u16(20), head, u32(packed.length), u32(size), u16(localName.length), u16(0), localName, packed]);
    const extra = entry.zip64 ? Buffer.concat([u16(1), u16(24), u64(size), u64(packed.length), u64(offset)]) : Buffer.alloc(0);
    const fields = entry.zip64 ? [0xffffffff, 0xffffffff, 0xffffffff] : [packed.length, size, offset];
    const [packedField = 0, sizeField = 0, offsetField = 0] = fields;
    directory.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), head, u32(packedField), u32(sizeField), u16(name.length), u16(extra.length), u16(0), u16(0), u16(0), u32(0), u32(offsetField), name, extra]));
    body.push(local);
    at += local.length;
  }
  const names = Buffer.concat(directory);
  const end64 = Buffer.concat([u32(0x06064b50), u64(44), u16(45), u16(45), u32(0), u32(0), u64(count), u64(count), u64(names.length), u64(at), u32(0x07064b50), u32(0), u64(at + names.length), u32(1)]);
  const end = zip64
    ? [end64, u32(0x06054b50), u32(0), u16(0xffff), u16(0xffff), u32(0xffffffff), u32(0xffffffff)]
    : [u32(0x06054b50), u32(0), u16(count), u16(count), u32(names.length), u32(at)];
  return Buffer.concat([...body, names, ...end, u16(comment.length), Buffer.from(comment, 'latin1')]);
};
