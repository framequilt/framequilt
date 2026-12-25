import type { Asset } from '../shared/model/types';
import { assetLimits, type AssetError, type AssetStore, type Bitmap } from './asset-store';

/** Longest display name an asset keeps, in UTF-16 units. */
export const assetNameLimit = 200;

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export type Refusal = { name: string; error: AssetError };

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

/**
 * Adds each file through the store, in order, and calls `onRead` with the count done after each one. A file over the size limit is
 * refused before it is read; the same bytes twice give one asset under the first name.
 */
export const readImages = async (
  files: readonly File[],
  add: AssetStore<Bitmap>['add'],
  onRead: (done: number) => void,
): Promise<{ assets: Asset[]; refused: Refusal[] }> => {
  const assets: Asset[] = [];
  const refused: Refusal[] = [];
  for (const [index, file] of files.entries()) {
    const name = assetName(file.name);
    const added = file.size > assetLimits.fileBytes ? ({ ok: false, error: 'file-too-large' } as const) : await addFile(file, add);
    if (!added.ok) refused.push({ name: name ?? '', error: added.error });
    else if (!assets.some((asset) => asset.sha256 === added.asset.sha256)) assets.push(name === undefined ? added.asset : { ...added.asset, name });
    onRead(index + 1);
  }
  return { assets, refused };
};

const addFile = async (file: File, add: AssetStore<Bitmap>['add']) => {
  try {
    return await add(new Uint8Array(await file.arrayBuffer()));
  } catch {
    // The file moved or vanished after it was chosen.
    return { ok: false, error: 'unreadable' } as const;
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
