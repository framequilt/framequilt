import type { Asset } from '../shared/model/types';
import { assetLimits, type AssetError, type AssetStore, type Bitmap } from './asset-store';

/** What a file picker offers, besides SVG; HEIC by extension, as a system may know no media type for it. */
export const acceptedImages = 'image/png,image/jpeg,image/webp,image/avif,.heic,.heif,.hif';

/** Longest display name an asset keeps, in UTF-16 units. */
export const assetNameLimit = 200;

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export type Refusal<E extends string = AssetError> = { name: string; error: E };

/** The base name of a file name, trimmed and cut to the cap; a browser gives no folder, but a pasted or odd name may hold one. */
export const assetName = (fileName: string): string | undefined => {
  const base = fileName.slice(Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\')) + 1).trim();
  // Whole graphemes only, so the cut never splits a character.
  let name = '';
  for (const { segment } of graphemes.segment(base)) {
    if (name.length + segment.length > assetNameLimit) break;
    name += segment;
  }
  name = name.trim();
  return name === '' ? undefined : name;
};

/** Natural order: "Screen 2" before "Screen 10", case ignored. */
export const byName = (a: { name: string }, b: { name: string }): number => collator.compare(a.name, b.name);

type Read<E extends string> = { ok: true; asset: Asset } | { ok: false; error: E };

/**
 * Adds each file through `add`, in order, and calls `onRead` with the count done after each one. A file over `maxBytes` is refused
 * before it is read; the same bytes twice give one asset under the first name.
 */
export const readFiles = async <E extends string>(
  files: readonly File[],
  add: (bytes: Uint8Array<ArrayBuffer>) => Promise<Read<E>>,
  onRead: (done: number) => void,
  maxBytes: number,
): Promise<{ assets: Asset[]; refused: Refusal<E | 'file-too-large' | 'unreadable'>[] }> => {
  const assets: Asset[] = [];
  const refused: Refusal<E | 'file-too-large' | 'unreadable'>[] = [];
  for (const [index, file] of files.entries()) {
    const name = assetName(file.name);
    const added = file.size > maxBytes ? ({ ok: false, error: 'file-too-large' } as const) : await addFile(file, add);
    if (!added.ok) refused.push({ name: name ?? '', error: added.error });
    else if (!assets.some((asset) => asset.sha256 === added.asset.sha256)) assets.push(name === undefined ? added.asset : { ...added.asset, name });
    onRead(index + 1);
  }
  return { assets, refused };
};

export const readImages = (files: readonly File[], add: AssetStore<Bitmap>['add'], onRead: (done: number) => void): Promise<{ assets: Asset[]; refused: Refusal[] }> =>
  readFiles(files, add, onRead, assetLimits.fileBytes);

const addFile = async <E extends string>(file: File, add: (bytes: Uint8Array<ArrayBuffer>) => Promise<Read<E>>): Promise<Read<E | 'unreadable'>> => {
  try {
    return await add(new Uint8Array(await file.arrayBuffer()));
  } catch {
    // The file moved or vanished after it was chosen.
    return { ok: false, error: 'unreadable' };
  }
};

/** Custom drag type of a library image; the data is the asset's hash. */
export const assetDragType = 'application/x-framequilt-asset';

/** The files of a drop or paste; links, text and folders are left out. Readable only while the event is being handled. */
export const transferredFiles = (data: DataTransfer | null): File[] =>
  [...(data?.items ?? [])].flatMap((item) => {
    if (item.kind !== 'file' || item.webkitGetAsEntry()?.isDirectory === true) return [];
    const file = item.getAsFile();
    return file ? [file] : [];
  });

/** True while a drag carries files or a library image, the drags the app accepts. */
export const carriesImages = (data: DataTransfer | null): boolean => data !== null && (data.types.includes('Files') || data.types.includes(assetDragType));
