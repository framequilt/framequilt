import type { Decoder, Shrinker } from './asset-store';

/** Decodes into a CPU-backed bitmap, with the file's EXIF orientation applied before any scaling. */
export const decodeImage: Decoder<ImageBitmap> = (blob, fit) =>
  fit ? createImageBitmap(blob, { resizeWidth: fit.width, resizeHeight: fit.height, resizeQuality: 'high' }) : createImageBitmap(blob);

// One surface for every thumbnail: the blob is taken from what is drawn at the call, so the next call may draw at once.
let surface: OffscreenCanvasRenderingContext2D | null = null;

/** Scales with the browser's high-quality resampling, then encodes a WebP of a few kilobytes. */
export const shrinkImage: Shrinker<ImageBitmap> = async (bitmap, fit) => {
  const small = await createImageBitmap(bitmap, { resizeWidth: fit.width, resizeHeight: fit.height, resizeQuality: 'high' });
  try {
    // Kept in the page's own memory: a surface in the graphics process comes back transparent, with no error, when that process dies.
    surface ??= new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    if (!surface) throw new Error('no 2D context');
    surface.canvas.width = small.width;
    surface.canvas.height = small.height;
    surface.drawImage(small, 0, 0);
    return await surface.canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
  } finally {
    small.close();
  }
};
