import type { Asset, AssetHash } from '../shared/model/types';
import { imageSize, sniffFormat, type ImageFormat, type PixelSize } from './image-bytes';

export const assetErrors = ['file-too-large', 'too-many-pixels', 'unsupported-format', 'svg-not-supported', 'unreadable'] as const;
/** Each has a catalog message under `asset-error.<error>`. */
export type AssetError = (typeof assetErrors)[number];
export type Added = { ok: true; asset: Asset } | { ok: false; error: AssetError };

export type Bitmap = { readonly width: number; readonly height: number; close: () => void };
/** `size` is the pixel size read from the file header. Throws when the image cannot be decoded. */
export type Decoder<B extends Bitmap> = (blob: Blob, format: ImageFormat, size: PixelSize) => Promise<B>;

// An 8K frame (7680 x 4320) fits; a decoded image stays under 160 MB.
export const assetLimits = { fileBytes: 50 * 1024 * 1024, pixels: 40_000_000, side: 16_384 } as const;
// Decoded bytes kept warm beyond what the last draws used: two phone screenshots, less than one 4K image.
const defaultCacheBytes = 32 * 1024 * 1024;

const mimeTypes: Record<ImageFormat, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };

export const fitsPixelCap = ({ width, height }: PixelSize): boolean =>
  width <= assetLimits.side && height <= assetLimits.side && width * height <= assetLimits.pixels;

const toHex = (digest: ArrayBuffer): string => [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

// `bytes` is the decoded size: four bytes a pixel. `asked` is set when the bitmap is asked for and cleared on trim; while set, a draw
// may hold the bitmap, so it is never closed. `claimed` is set once the project or its history has listed the image.
type Entry<B> = {
  asset: Asset;
  blob: Blob;
  format: ImageFormat;
  size: PixelSize;
  bytes: number;
  decoded: B | null;
  decoding: Promise<B | null> | null;
  asked: boolean;
  claimed: boolean;
};

export type AssetStore<B extends Bitmap> = {
  /** Checks, hashes and decodes the bytes of a PNG, JPEG, WebP or AVIF image; the same bytes give the same asset. An SVG is refused unread. */
  add: (bytes: Uint8Array<ArrayBuffer>) => Promise<Added>;
  /** Registers the image of an element that ships with the app or an installed pack. */
  addElement: (packId: string, elementId: string, bytes: Uint8Array<ArrayBuffer>) => Promise<Added>;
  image: (hash: AssetHash) => Promise<B | null>;
  element: (packId: string, elementId: string) => Promise<B | null>;
  /** Closes bitmaps not asked for since the last trim, least recently used first, while the decoded total is past the cache size. */
  trim: () => void;
  /**
   * Frees what the project no longer draws: the bitmap of an image missing from `present`, and the bytes too when `kept` (the images
   * undo or redo can bring back) lacks it as well. An image that was added but has not yet appeared in either set is kept.
   */
  retain: (present: ReadonlySet<AssetHash>, kept: ReadonlySet<AssetHash>) => void;
  /** Encoded size of an image in bytes; 0 when the store does not hold it. */
  fileBytes: (hash: AssetHash) => number;
};

/**
 * Keeps the encoded bytes of every image of the open project, so undo can bring a removed one back, and a cache of decoded bitmaps
 * that drops cold images on trim and decodes them again when they are next drawn.
 */
export const createAssetStore = <B extends Bitmap>(decode: Decoder<B>, cacheBytes = defaultCacheBytes): AssetStore<B> => {
  // Map order is use order: an entry moves to the end each time its bitmap is asked for.
  const entries = new Map<AssetHash, Entry<B>>();
  const adding = new Map<AssetHash, Promise<Added>>();
  const elements = new Map<string, AssetHash>();

  const touch = (hash: AssetHash, entry: Entry<B>): void => {
    entries.delete(hash);
    entries.set(hash, entry);
  };

  const decodeChecked = async (blob: Blob, format: ImageFormat, size: PixelSize): Promise<B | AssetError> => {
    try {
      const bitmap = await decode(blob, format, size);
      if (fitsPixelCap(bitmap)) return bitmap;
      bitmap.close();
      return 'too-many-pixels';
    } catch {
      return 'unreadable';
    }
  };

  const close = (entry: Entry<B>): void => {
    entry.decoded?.close();
    entry.decoded = null;
  };

  // Bitmaps a draw asked for since the last trim stay: the draw may still hold them.
  const evict = (): void => {
    const held = [...entries.values()].filter((entry) => entry.decoded !== null);
    let total = held.reduce((sum, entry) => sum + entry.bytes, 0);
    for (const entry of held) {
      if (total <= cacheBytes) break;
      if (entry.asked) continue;
      close(entry);
      total -= entry.bytes;
    }
  };

  const store = async (hash: AssetHash, bytes: Uint8Array<ArrayBuffer>, format: ImageFormat, size: PixelSize): Promise<Added> => {
    const blob = new Blob([bytes], { type: mimeTypes[format] });
    const decoded = await decodeChecked(blob, format, size);
    if (typeof decoded === 'string') return { ok: false, error: decoded };
    if (decoded.width === 0 || decoded.height === 0) return { ok: false, error: 'unreadable' };
    const asset: Asset = { sha256: hash, ext: format, kind: 'image', width: decoded.width, height: decoded.height };
    entries.set(hash, { asset, blob, format, size, bytes: decoded.width * decoded.height * 4, decoded, decoding: null, asked: false, claimed: false });
    evict();
    return { ok: true, asset };
  };

  const check = (bytes: Uint8Array<ArrayBuffer>): { format: ImageFormat; size: PixelSize } | AssetError => {
    if (bytes.length > assetLimits.fileBytes) return 'file-too-large';
    const format = sniffFormat(bytes);
    if (!format) return 'unsupported-format';
    if (format === 'svg') return 'svg-not-supported';
    const size = imageSize(bytes, format);
    if (!size || size.width === 0 || size.height === 0) return 'unreadable';
    return fitsPixelCap(size) ? { format, size } : 'too-many-pixels';
  };

  const addChecked = async (bytes: Uint8Array<ArrayBuffer>): Promise<Added> => {
    const checked = check(bytes);
    if (typeof checked === 'string') return { ok: false, error: checked };
    const hash = toHex(await crypto.subtle.digest('SHA-256', bytes));
    const known = entries.get(hash);
    if (known) return { ok: true, asset: known.asset };
    const pending = adding.get(hash) ?? store(hash, bytes, checked.format, checked.size);
    adding.set(hash, pending);
    try {
      return await pending;
    } finally {
      adding.delete(hash);
    }
  };

  // A batch of files must not stop at a bad one, so nothing a file contains can make add throw.
  const add = async (bytes: Uint8Array<ArrayBuffer>): Promise<Added> => {
    try {
      return await addChecked(bytes);
    } catch {
      return { ok: false, error: 'unreadable' };
    }
  };

  const image = (hash: AssetHash): Promise<B | null> => {
    const entry = entries.get(hash);
    if (!entry) return Promise.resolve(null);
    touch(hash, entry);
    entry.asked = true;
    if (entry.decoded) return Promise.resolve(entry.decoded);
    entry.decoding ??= decodeChecked(entry.blob, entry.format, entry.size).then((decoded) => {
      entry.decoding = null;
      entry.decoded = typeof decoded === 'string' ? null : decoded;
      return entry.decoded;
    });
    return entry.decoding;
  };

  const elementKey = (packId: string, elementId: string): string => JSON.stringify([packId, elementId]);

  return {
    add,
    addElement: async (packId, elementId, bytes) => {
      const added = await add(bytes);
      if (added.ok) elements.set(elementKey(packId, elementId), added.asset.sha256);
      return added;
    },
    image,
    element: (packId, elementId) => {
      const hash = elements.get(elementKey(packId, elementId));
      return hash === undefined ? Promise.resolve(null) : image(hash);
    },
    trim: () => {
      evict();
      for (const entry of entries.values()) entry.asked = false;
    },
    retain: (present, kept) => {
      const elementHashes = new Set(elements.values());
      for (const [hash, entry] of entries) {
        if (present.has(hash) || kept.has(hash)) entry.claimed = true;
        if (present.has(hash) || elementHashes.has(hash)) continue;
        if (!entry.asked) close(entry);
        if (entry.claimed && !kept.has(hash)) entries.delete(hash);
      }
    },
    fileBytes: (hash) => entries.get(hash)?.blob.size ?? 0,
  };
};
