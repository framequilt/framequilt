import type { Result, SvgRaster, SvgRefusal } from '../shared/ipc';
import type { Asset, AssetHash } from '../shared/model/types';
import { imageSize, sniffFormat, type ImageFormat, type PixelSize } from '../shared/image-bytes';
import type { Recolour } from './engine/recolour';

export const assetErrors = ['file-too-large', 'too-many-pixels', 'unsupported-format', 'svg-not-drawn', 'svg-busy', 'unreadable'] as const;
/** Each has a catalog message under `asset-error.<error>`. */
export type AssetError = (typeof assetErrors)[number];
export type Added = { ok: true; asset: Asset } | { ok: false; error: AssetError };

export type Bitmap = { readonly width: number; readonly height: number; close: () => void };
/** Decodes at full size, or scaled to exactly `fit` when given. Throws when the image cannot be decoded. */
export type Decoder<B extends Bitmap> = (blob: Blob, fit?: PixelSize) => Promise<B>;
/** Scales a decoded bitmap to `fit` and encodes it as a small image file. */
export type Shrinker<B extends Bitmap> = (bitmap: B, fit: PixelSize) => Promise<Blob>;
/** Draws SVG bytes outside the page and returns the picture as a PNG. */
export type Rasteriser = (bytes: Uint8Array<ArrayBuffer>) => Promise<Result<SvgRaster>>;

// An 8K frame (7680 x 4320) fits; a decoded image stays under 160 MB.
export const assetLimits = { fileBytes: 50 * 1024 * 1024, pixels: 40_000_000, side: 16_384 } as const;
// Decoded bytes kept warm beyond what the last draws used: two phone screenshots, less than one 4K image.
const defaultCacheBytes = 32 * 1024 * 1024;
/** Longest side of a thumbnail in pixels: a library tile's picture area, about 72 CSS px, at twice its size. At most 81 KB decoded. */
export const thumbnailSide = 144;
/** Decoded bytes of all thumbnails together: about 75 square ones or 160 phone screenshots. */
export const thumbnailCacheBytes = 6 * 1024 * 1024;

const refusalErrors: Record<SvgRefusal, AssetError> = { 'too-large': 'svg-not-drawn', 'too-slow': 'svg-not-drawn', busy: 'svg-busy', 'not-drawable': 'unreadable' };

const mimeTypes: Record<ImageFormat, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };

export const fitsPixelCap = ({ width, height }: PixelSize): boolean =>
  width <= assetLimits.side && height <= assetLimits.side && width * height <= assetLimits.pixels;

// The asset records the decoded size, orientation applied, so the scaled copy keeps the picture's aspect.
const thumbnailFit = ({ width = 1, height = 1 }: Asset): PixelSize => {
  const scale = Math.min(1, thumbnailSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
};

const toHex = (digest: ArrayBuffer): string => [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

// `bytes` is the decoded size: four bytes a pixel. `asked` is set when the bitmap is asked for and cleared on trim; while set, a draw
// may hold the bitmap, so it is never closed. `spare` marks the source of a recoloured picture that no draw shows as it is.
type Picture<B> = {
  bytes: number;
  decoded: B | null;
  decoding: Promise<B | null> | null;
  asked: boolean;
  spare: boolean;
};

// `claimed` is set once the project or its history has listed the image.
type Entry<B> = Picture<B> & {
  asset: Asset;
  blob: Blob;
  // The thumbnail as a small file, taken from the decode that adding the image needs anyway; null without a shrinker.
  proxy: Blob | null;
  claimed: boolean;
};

export type AssetStore<B extends Bitmap> = {
  /**
   * Checks, hashes and decodes the bytes of a PNG, JPEG, WebP or AVIF image; the same bytes give the same asset. An SVG is never read
   * here: the rasteriser draws it and the PNG it returns is added in its place.
   */
  add: (bytes: Uint8Array<ArrayBuffer>) => Promise<Added>;
  /** Registers the image of an element that ships with the app or an installed pack. It counts as asked for: add it when a draw needs it. */
  addElement: (packId: string, elementId: string, bytes: Uint8Array<ArrayBuffer>) => Promise<Added>;
  image: (hash: AssetHash) => Promise<B | null>;
  /**
   * A copy at most `thumbnailSide` pixels on its longer side. Kept with others under `thumbnailCacheBytes`, least recently asked for
   * closed first, so a caller draws it at once and asks again later.
   */
  thumbnail: (hash: AssetHash) => Promise<B | null>;
  /** With `recolour`, the picture that makes of the element, kept in the same cache as the decoded bitmaps. */
  element: (packId: string, elementId: string, recolour?: Recolour<B>) => Promise<B | null>;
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
export const createAssetStore = <B extends Bitmap>(
  decode: Decoder<B>,
  cacheBytes = defaultCacheBytes,
  shrink?: Shrinker<B>,
  rasterise?: Rasteriser,
): AssetStore<B> => {
  const entries = new Map<AssetHash, Entry<B>>();
  // Keyed by the element's hash and the recolouring; one whose bitmap was closed is dropped.
  const recoloured = new Map<string, Picture<B>>();
  // Every picture of the two maps, in use order: one moves to the end each time its bitmap is asked for.
  const pictures = new Set<Picture<B>>();
  // Keyed by the hash of the bytes added, which for an SVG is not the hash of the PNG it became.
  const adding = new Map<string, Promise<Added>>();
  // The PNG each SVG became, so adding the same SVG again draws nothing while the project still holds that PNG.
  const drawnSvgs = new Map<string, AssetHash>();
  const elements = new Map<string, AssetHash>();
  // Map order is use order, as for `pictures`.
  const thumbnails = new Map<AssetHash, { bitmap: Promise<B | null>; bytes: number }>();
  // Without a small copy a thumbnail decodes the whole picture first; one at a time keeps a screen of tiles from holding many such decodes.
  let making: Promise<unknown> = Promise.resolve();

  const ask = (picture: Picture<B>, make: () => Promise<B | null>): Promise<B | null> => {
    pictures.delete(picture);
    pictures.add(picture);
    picture.asked = true;
    if (picture.decoded) return Promise.resolve(picture.decoded);
    picture.decoding ??= make()
      .then((made) => (picture.decoded = made))
      .finally(() => {
        picture.decoding = null;
      });
    return picture.decoding;
  };

  const decodeChecked = async (blob: Blob): Promise<B | AssetError> => {
    try {
      const bitmap = await decode(blob);
      if (fitsPixelCap(bitmap)) return bitmap;
      bitmap.close();
      return 'too-many-pixels';
    } catch {
      return 'unreadable';
    }
  };

  const close = (picture: Picture<B>): void => {
    picture.decoded?.close();
    picture.decoded = null;
  };

  // Bitmaps a draw asked for since the last trim stay: the draw may still hold them. A spare source goes before anything a draw shows.
  const evict = (): void => {
    const held = [...pictures].filter((picture) => picture.decoded !== null).sort((a, b) => Number(b.spare) - Number(a.spare));
    let total = held.reduce((sum, picture) => sum + picture.bytes, 0);
    for (const picture of held) {
      if (total <= cacheBytes) break;
      if (picture.asked) continue;
      close(picture);
      total -= picture.bytes;
    }
    for (const [key, picture] of recoloured) {
      if (picture.decoded || picture.decoding) continue;
      recoloured.delete(key);
      pictures.delete(picture);
    }
  };

  const store = async (hash: AssetHash, bytes: Uint8Array<ArrayBuffer>, format: ImageFormat, asked: boolean): Promise<Added> => {
    const blob = new Blob([bytes], { type: mimeTypes[format] });
    const decoded = await decodeChecked(blob);
    if (typeof decoded === 'string') return { ok: false, error: decoded };
    if (decoded.width === 0 || decoded.height === 0) return { ok: false, error: 'unreadable' };
    const asset: Asset = { sha256: hash, ext: format, kind: 'image', width: decoded.width, height: decoded.height };
    const proxy = shrink ? await shrink(decoded, thumbnailFit(asset)).catch(() => null) : null;
    const entry: Entry<B> = { asset, blob, proxy, bytes: decoded.width * decoded.height * 4, decoded, decoding: null, asked, spare: asked, claimed: false };
    entries.set(hash, entry);
    pictures.add(entry);
    evict();
    return { ok: true, asset };
  };

  // The header size only screens the caps, which treat width and height alike, so a rotation the header leaves out changes nothing.
  const check = (bytes: Uint8Array<ArrayBuffer>): { format: ImageFormat | 'svg' } | AssetError => {
    if (bytes.length > assetLimits.fileBytes) return 'file-too-large';
    const format = sniffFormat(bytes);
    if (!format) return 'unsupported-format';
    if (format === 'svg') return { format };
    const size = imageSize(bytes, format);
    if (!size || size.width === 0 || size.height === 0) return 'unreadable';
    return fitsPixelCap(size) ? { format } : 'too-many-pixels';
  };

  const addChecked = async (bytes: Uint8Array<ArrayBuffer>, asked: boolean): Promise<Added> => {
    const checked = check(bytes);
    if (typeof checked === 'string') return { ok: false, error: checked };
    const hash = toHex(await crypto.subtle.digest('SHA-256', bytes));
    const known = entries.get(drawnSvgs.get(hash) ?? hash);
    if (known) return { ok: true, asset: known.asset };
    const pending = adding.get(hash) ?? (checked.format === 'svg' ? addSvg(hash, bytes) : store(hash, bytes, checked.format, asked));
    adding.set(hash, pending);
    try {
      return await pending;
    } finally {
      adding.delete(hash);
    }
  };

  const addSvg = async (hash: string, bytes: Uint8Array<ArrayBuffer>): Promise<Added> => {
    if (!rasterise) return { ok: false, error: 'svg-not-drawn' };
    const drawn = await rasterise(bytes);
    if (!drawn.ok) return { ok: false, error: 'unreadable' };
    if ('refused' in drawn.value) return { ok: false, error: refusalErrors[drawn.value.refused] };
    // Only a PNG may come back, so a drawing can never be sent to be drawn again.
    if (sniffFormat(drawn.value.png) !== 'png') return { ok: false, error: 'unreadable' };
    // Main keeps every drawing under the file cap; a larger answer is not taken as one.
    if (drawn.value.png.length > assetLimits.fileBytes) return { ok: false, error: 'svg-not-drawn' };
    const added = await addChecked(drawn.value.png, false);
    if (added.ok) drawnSvgs.set(hash, added.asset.sha256);
    return added;
  };

  // A batch of files must not stop at a bad one, so nothing a file contains can make add throw.
  const add = async (bytes: Uint8Array<ArrayBuffer>, asked = false): Promise<Added> => {
    try {
      return await addChecked(bytes, asked);
    } catch {
      return { ok: false, error: 'unreadable' };
    }
  };

  const decodeEntry = (entry: Entry<B>): Promise<B | null> =>
    ask(entry, async () => {
      const decoded = await decodeChecked(entry.blob);
      return typeof decoded === 'string' ? null : decoded;
    });

  const image = (hash: AssetHash): Promise<B | null> => {
    const entry = entries.get(hash);
    if (!entry) return Promise.resolve(null);
    entry.spare = false;
    return decodeEntry(entry);
  };

  const recolouredImage = (hash: AssetHash, { key, apply }: Recolour<B>): Promise<B | null> => {
    const name = `${hash}\n${key}`;
    const picture = recoloured.get(name) ?? { bytes: 0, decoded: null, decoding: null, asked: true, spare: false };
    recoloured.set(name, picture);
    return ask(picture, async () => {
      const entry = entries.get(hash);
      if (!entry) return null;
      // Asked for since the last trim, it may be a picture the same draw shows as it is; that one is not spare.
      if (!entry.asked) entry.spare = true;
      const source = await decodeEntry(entry);
      if (!source) return null;
      const made = apply(source);
      picture.bytes = made.width * made.height * 4;
      return made;
    });
  };

  const thumbnail = (hash: AssetHash): Promise<B | null> => {
    const entry = entries.get(hash);
    if (!entry) return Promise.resolve(null);
    const fit = thumbnailFit(entry.asset);
    let kept = thumbnails.get(hash);
    if (!kept) {
      kept = { bitmap: making.then(() => decode(entry.proxy ?? entry.blob, fit)).catch(() => null), bytes: fit.width * fit.height * 4 };
      making = kept.bitmap;
    }
    thumbnails.delete(hash);
    thumbnails.set(hash, kept);
    let total = [...thumbnails.values()].reduce((sum, thumbnail) => sum + thumbnail.bytes, 0);
    for (const [oldest, thumbnail] of thumbnails) {
      if (total <= thumbnailCacheBytes || oldest === hash) break;
      dropThumbnail(oldest);
      total -= thumbnail.bytes;
    }
    return kept.bitmap;
  };

  const dropThumbnail = (hash: AssetHash): void => {
    void thumbnails.get(hash)?.bitmap.then((bitmap) => bitmap?.close());
    thumbnails.delete(hash);
  };

  const forget = (hash: AssetHash, entry: Entry<B>): void => {
    entries.delete(hash);
    pictures.delete(entry);
    dropThumbnail(hash);
  };

  const elementKey = (packId: string, elementId: string): string => JSON.stringify([packId, elementId]);

  return {
    add: (bytes) => add(bytes),
    addElement: async (packId, elementId, bytes) => {
      const added = await add(bytes, true);
      if (added.ok) elements.set(elementKey(packId, elementId), added.asset.sha256);
      return added;
    },
    image,
    thumbnail,
    element: (packId, elementId, recolour) => {
      const hash = elements.get(elementKey(packId, elementId));
      if (hash === undefined) return Promise.resolve(null);
      return recolour ? recolouredImage(hash, recolour) : image(hash);
    },
    trim: () => {
      evict();
      for (const picture of pictures) picture.asked = false;
    },
    retain: (present, kept) => {
      const elementHashes = new Set(elements.values());
      for (const [hash, entry] of entries) {
        if (present.has(hash) || kept.has(hash)) entry.claimed = true;
        if (present.has(hash) || elementHashes.has(hash)) continue;
        if (!entry.asked) close(entry);
        if (entry.claimed && !kept.has(hash)) forget(hash, entry);
      }
    },
    fileBytes: (hash) => entries.get(hash)?.blob.size ?? 0,
  };
};
