import type { HeicPicture, HeicRefusal, Result, SvgRaster, SvgRefusal } from '../shared/ipc';
import type { Asset, AssetHash } from '../shared/model/types';
import { assetLimits, fitsPixelCap, imageSize, sniffFormat, type ImageFormat, type PixelSize } from '../shared/image-bytes';
import type { Recolour } from './engine/recolour';

export { assetLimits, fitsPixelCap };

export const assetErrors = [
  'file-too-large',
  'too-many-pixels',
  'unsupported-format',
  'svg-not-drawn',
  'svg-too-slow',
  'svg-busy',
  'heic-no-decoder',
  'heic-too-slow',
  'heic-too-large',
  'heic-busy',
  'unreadable',
] as const;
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
/** Decodes a HEIC file outside the page and returns the picture as a PNG. */
export type HeicDecoder = (bytes: Uint8Array<ArrayBuffer>) => Promise<Result<HeicPicture>>;

// Decoded bytes kept warm between draws: room for one 4K image (31.6 MiB), as a drag may draw its slide in turn with others.
const defaultCacheBytes = 32 * 1024 * 1024;
// Kept once the draws have stopped: two 1320 by 2868 screenshots (28.9 MiB), but not one 4K image.
const restingCacheBytes = 30 * 1024 * 1024;
/** Longest side of a thumbnail in pixels: a library tile's picture area, about 72 CSS px, at twice its size. At most 81 KB decoded. */
export const thumbnailSide = 144;
/** Decoded bytes of all thumbnails together: about 75 square ones or 160 phone screenshots. */
export const thumbnailCacheBytes = 6 * 1024 * 1024;

const svgErrors: Record<SvgRefusal, AssetError> = { 'too-large': 'svg-not-drawn', 'too-slow': 'svg-too-slow', busy: 'svg-busy', 'not-drawable': 'unreadable' };
const heicErrors: Record<HeicRefusal, AssetError> = {
  'file-too-large': 'file-too-large',
  'too-many-pixels': 'too-many-pixels',
  unreadable: 'unreadable',
  'no-decoder': 'heic-no-decoder',
  'too-slow': 'heic-too-slow',
  'png-too-large': 'heic-too-large',
  busy: 'heic-busy',
};

const mimeTypes: Record<ImageFormat, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };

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
  /** Adds a PNG, JPEG, WebP or AVIF image; the same bytes give the same asset. An SVG or a HEIC picture is never decoded here: the PNG
   * made of it outside the page is added in its place. */
  add: (bytes: Uint8Array<ArrayBuffer>) => Promise<Added>;
  /** Registers the image of an element that ships with the app or an installed pack. It counts as asked for: add it when a draw needs it. */
  addElement: (packId: string, elementId: string, bytes: Uint8Array<ArrayBuffer>) => Promise<Added>;
  image: (hash: AssetHash) => Promise<B | null>;
  /** A copy at most `thumbnailSide` pixels on its longer side. The store closes it when `thumbnailCacheBytes` runs out, so draw it at once
   * and ask again later. */
  thumbnail: (hash: AssetHash) => Promise<B | null>;
  /** With `recolour`, the picture that makes of the element, kept in the same cache as the decoded bitmaps. */
  element: (packId: string, elementId: string, recolour?: Recolour<B>) => Promise<B | null>;
  /** Closes bitmaps not asked for since the last trim, least recently used first, while the decoded total is past the cache size.
   * `resting` says that the draws have stopped, so less is kept. */
  trim: (resting?: boolean) => void;
  /** Frees the bitmap of an image missing from `present`, and its bytes too when `kept` (what undo or redo can bring back) lacks it.
   * An image that was added but has not yet appeared in either set is kept. */
  retain: (present: ReadonlySet<AssetHash>, kept: ReadonlySet<AssetHash>) => void;
  /** Encoded size of an image in bytes; 0 when the store does not hold it. */
  fileBytes: (hash: AssetHash) => number;
};

/** Keeps the encoded bytes of every image of the open project, so undo can bring a removed one back, and a cache of decoded bitmaps
 * that drops cold images on trim. */
export const createAssetStore = <B extends Bitmap>(
  decode: Decoder<B>,
  cacheBytes = defaultCacheBytes,
  shrink?: Shrinker<B>,
  rasterise?: Rasteriser,
  decodeHeic?: HeicDecoder,
): AssetStore<B> => {
  const entries = new Map<AssetHash, Entry<B>>();
  // Keyed by the element's hash and the recolouring; one whose bitmap was closed is dropped.
  const recoloured = new Map<string, Picture<B>>();
  // Every picture of the two maps, in use order: one moves to the end each time its bitmap is asked for.
  const pictures = new Set<Picture<B>>();
  // Keyed by the hash of the bytes added, which for an SVG or a HEIC file is not the hash of the PNG it became.
  const adding = new Map<string, Promise<Added>>();
  // The PNG each SVG or HEIC file became, so adding the same file again converts nothing while the project still holds that PNG.
  const converted = new Map<string, AssetHash>();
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
  const evict = (limit = cacheBytes): void => {
    const held = [...pictures].filter((picture) => picture.decoded !== null).sort((a, b) => Number(b.spare) - Number(a.spare));
    let total = held.reduce((sum, picture) => sum + picture.bytes, 0);
    for (const picture of held) {
      if (total <= limit) break;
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
  const check = (bytes: Uint8Array<ArrayBuffer>): { format: ImageFormat | 'svg' | 'heic' } | AssetError => {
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
    const known = entries.get(converted.get(hash) ?? hash);
    if (known) return { ok: true, asset: known.asset };
    const pending = adding.get(hash) ?? addNew(hash, bytes, checked.format, asked);
    adding.set(hash, pending);
    try {
      return await pending;
    } finally {
      adding.delete(hash);
    }
  };

  const addNew = (hash: string, bytes: Uint8Array<ArrayBuffer>, format: ImageFormat | 'svg' | 'heic', asked: boolean): Promise<Added> => {
    if (format === 'svg') return addConverted(hash, bytes, rasterise, svgErrors, 'svg-not-drawn', 'svg-not-drawn');
    if (format === 'heic') return addConverted(hash, bytes, decodeHeic, heicErrors, 'heic-no-decoder', 'heic-too-large');
    return store(hash, bytes, format, asked);
  };

  const addConverted = async <R extends string>(
    hash: string,
    bytes: Uint8Array<ArrayBuffer>,
    convert: ((bytes: Uint8Array<ArrayBuffer>) => Promise<Result<{ png: Uint8Array<ArrayBuffer> } | { refused: R }>>) | undefined,
    errors: Record<R, AssetError>,
    noConverter: AssetError,
    pngTooLarge: AssetError,
  ): Promise<Added> => {
    if (!convert) return { ok: false, error: noConverter };
    const answer = await convert(bytes);
    if (!answer.ok) return { ok: false, error: 'unreadable' };
    if ('refused' in answer.value) return { ok: false, error: errors[answer.value.refused] };
    // Only a PNG may come back, so a picture can never be sent to be converted again.
    if (sniffFormat(answer.value.png) !== 'png') return { ok: false, error: 'unreadable' };
    // Main keeps every PNG under the file cap; a larger answer is not taken as one.
    if (answer.value.png.length > assetLimits.fileBytes) return { ok: false, error: pngTooLarge };
    const added = await addChecked(answer.value.png, false);
    if (added.ok) converted.set(hash, added.asset.sha256);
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
    trim: (resting = false) => {
      evict(resting ? Math.min(cacheBytes, restingCacheBytes) : cacheBytes);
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
