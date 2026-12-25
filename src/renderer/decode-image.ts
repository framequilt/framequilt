import type { Decoder } from './asset-store';

/** Decodes into a CPU-backed bitmap, with the file's EXIF orientation applied. */
export const decodeImage: Decoder<ImageBitmap> = (blob) => createImageBitmap(blob);
