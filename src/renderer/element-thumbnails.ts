import { thumbnailSide } from './asset-store';
import { elementUrl } from './assets/elements/elements';
import { decodeImage } from './decode-image';

const kept = new Map<string, Promise<ImageBitmap | null>>();
// One at a time: each decode holds the whole picture (4 MB) until it is scaled down.
let last: Promise<unknown> = Promise.resolve();

/** A bundled object's picture at tile size, at most 81 KB. All are kept, since the pack is small; the asset store keeps only full pictures of elements. */
export const elementThumbnail = (file: string): Promise<ImageBitmap | null> => {
  const known = kept.get(file);
  if (known) return known;
  const picture = last
    .then(async () => decodeImage(await (await fetch(elementUrl(file) ?? '')).blob(), { width: thumbnailSide, height: thumbnailSide }))
    .catch(() => {
      kept.delete(file);
      return null;
    });
  kept.set(file, picture);
  last = picture;
  return picture;
};
