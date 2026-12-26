import type { Asset, AssetHash } from '../shared/model/types';

/** A font file larger than this is refused before it is read; it leaves room for a full CJK family. */
export const fontFileLimit = 20 * 1024 * 1024;

export const fontErrors = ['file-too-large', 'not-a-font', 'unreadable'] as const;
/** Each has a catalog message under `font-error.<error>`. */
export type FontError = (typeof fontErrors)[number];
export type FontFormat = 'ttf' | 'otf' | 'woff' | 'woff2';
export type AddedFont = { ok: true; asset: Asset } | { ok: false; error: FontError };

/** Registers `bytes` as a face of the CSS family `family`; rejects when the platform cannot use them. */
export type FontLoader = (family: string, bytes: Uint8Array<ArrayBuffer>) => Promise<void>;

export type FontStore = {
  /** Checks the first bytes, hashes and loads a TTF, OTF, WOFF or WOFF2 file; the same bytes give the same font. */
  add: (bytes: Uint8Array<ArrayBuffer>) => Promise<AddedFont>;
  /** Resolves true when a font of this store is loaded under `fontId`. */
  provide: (fontId: string) => Promise<boolean>;
  /** The file's bytes, for saving the font with the project. */
  bytes: (hash: AssetHash) => Uint8Array<ArrayBuffer> | null;
};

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

const prefix = 'user-';
/** The family name a project font draws under, which the text layer stores as its font id. */
export const userFontId = (hash: AssetHash): string => `${prefix}${hash}`;
export const isUserFontId = (fontId: string): boolean => fontId.startsWith(prefix);

const toHex = (digest: ArrayBuffer): string => [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

export const createFontStore = (load: FontLoader): FontStore => {
  const fonts = new Map<AssetHash, { bytes: Uint8Array<ArrayBuffer>; added: Promise<AddedFont> }>();

  const loadChecked = async (hash: AssetHash, bytes: Uint8Array<ArrayBuffer>, ext: FontFormat): Promise<AddedFont> => {
    try {
      await load(userFontId(hash), bytes);
      return { ok: true, asset: { sha256: hash, ext, kind: 'font' } };
    } catch {
      fonts.delete(hash);
      return { ok: false, error: 'unreadable' };
    }
  };

  return {
    add: async (bytes) => {
      if (bytes.length > fontFileLimit) return { ok: false, error: 'file-too-large' };
      const ext = sniffFont(bytes);
      if (!ext) return { ok: false, error: 'not-a-font' };
      const hash = toHex(await crypto.subtle.digest('SHA-256', bytes));
      const known = fonts.get(hash);
      if (known) return known.added;
      const added = loadChecked(hash, bytes, ext);
      fonts.set(hash, { bytes, added });
      return added;
    },
    provide: async (fontId) => {
      const font = isUserFontId(fontId) ? fonts.get(fontId.slice(prefix.length)) : undefined;
      return font ? (await font.added).ok : false;
    },
    bytes: (hash) => fonts.get(hash)?.bytes ?? null,
  };
};

// One face per file: it answers for every weight, so a weight never makes the platform draw a synthetic bold.
const loadFontFace: FontLoader = async (family, bytes) => {
  const face = new FontFace(family, bytes, { weight: '1 1000' });
  await face.load();
  document.fonts.add(face);
};

/** The fonts the user imported in this session. */
export const userFonts = createFontStore(loadFontFace);
