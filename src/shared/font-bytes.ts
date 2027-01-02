export type FontFormat = 'ttf' | 'otf' | 'woff' | 'woff2';

const signatures: [number[], FontFormat][] = [
  [[0x00, 0x01, 0x00, 0x00], 'ttf'],
  [[0x74, 0x72, 0x75, 0x65], 'ttf'],
  [[0x4f, 0x54, 0x54, 0x4f], 'otf'],
  [[0x77, 0x4f, 0x46, 0x46], 'woff'],
  [[0x77, 0x4f, 0x46, 0x32], 'woff2'],
];

/** The format by the file's first four bytes, never its name; a collection (ttcf) is not taken. */
export const sniffFont = (bytes: Uint8Array): FontFormat | null =>
  signatures.find(([tag]) => tag.every((byte, index) => bytes[index] === byte))?.[1] ?? null;
