import type { Page } from '@playwright/test';
import type { Asset } from '../../src/shared/model/types';
import { assetStore, editorStore } from './launch';

/**
 * `detail` draws translucent discs over the base colour so the PNG does not shrink to almost nothing; 0 gives a flat colour.
 * `noise` fills that many rows at the top with seeded noise, which PNG cannot compress, to make large files.
 */
export type Picture = { width: number; height: number; colour: string; detail: number; noise?: number; name?: string };

/** The files `drawFiles` leaves in the page. */
export type FilesWindow = { testFiles: File[] };

/** Draws each picture in the page as a PNG file, named `picture-<n>.png` unless it has a name, and keeps them in the page as `window.testFiles`. */
export const drawFiles = (page: Page, pictures: Picture[]): Promise<void> =>
  page.evaluate((list) => {
    const files: File[] = [];
    const encoder = document.createElement('canvas');
    const slot = encoder.getContext('bitmaprenderer');
    for (const [index, picture] of list.entries()) {
      // On the CPU, so drawing the test pictures leaves no textures in the GPU process to count against the app.
      const context = new OffscreenCanvas(picture.width, picture.height).getContext('2d', { willReadFrequently: true });
      if (!context || !slot) throw new Error('no canvas context');
      context.fillStyle = picture.colour;
      context.fillRect(0, 0, picture.width, picture.height);
      for (let k = 0; k < picture.detail; k += 1) {
        context.fillStyle = `hsla(${String((k * 37) % 360)}, 80%, 60%, 0.5)`;
        context.beginPath();
        context.arc((k * 97) % picture.width, (k * 53) % picture.height, 40 + (k % 7) * 30, 0, Math.PI * 2);
        context.fill();
      }
      if (picture.noise) {
        const band = context.createImageData(picture.width, picture.noise);
        // xorshift32, seeded per picture so each file differs.
        let seed = 2_463_534_242 + index;
        for (let i = 0; i < band.data.length; i += 1) {
          seed ^= seed << 13;
          seed ^= seed >>> 17;
          seed ^= seed << 5;
          band.data[i] = i % 4 === 3 ? 255 : seed & 255;
        }
        context.putImageData(band, 0, 0);
      }
      const name = picture.name ?? `picture-${String(index + 1)}.png`;
      // `convertToBlob` waits for idle time, a second or more a picture in a page whose frames are late. This encodes at once, and
      // without the GPU process, which a 2D canvas element would wait for.
      slot.transferFromImageBitmap(context.canvas.transferToImageBitmap());
      const [, base64] = encoder.toDataURL('image/png').split(',');
      if (!base64) throw new Error(`no PNG of ${name}`);
      files.push(new File([Uint8Array.fromBase64(base64)], name, { type: 'image/png' }));
    }
    (window as unknown as FilesWindow).testFiles = files;
  }, pictures);

/** Draws each picture in the page, adds its PNG bytes through the asset store and the project, and returns the assets with the milliseconds `add` took. */
export const addPictures = async (page: Page, pictures: Picture[]): Promise<{ assets: Asset[]; addMs: number[] }> => {
  await drawFiles(page, pictures);
  const assets = await assetStore(page);
  const store = await editorStore(page);
  return page.evaluate(
    async ({ assets: assetsInPage, store: editor }) => {
      const added: Asset[] = [];
      const addMs: number[] = [];
      for (const file of (window as unknown as FilesWindow).testFiles) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const started = performance.now();
        const result = await assetsInPage.add(bytes);
        addMs.push(performance.now() - started);
        if (!result.ok) throw new Error(result.error);
        editor.dispatch({ type: 'addAsset', asset: result.asset });
        added.push(result.asset);
      }
      // Dropped, so the test's own copies of the bytes do not count against the app's memory.
      (window as unknown as FilesWindow).testFiles = [];
      return { assets: added, addMs };
    },
    { assets, store },
  );
};

/** Hands the files `drawFiles` left in the page to the file input with this test id, as the file chooser does, and drops the page's copies. */
export const chooseDrawnFiles = (page: Page, testId: string): Promise<void> =>
  page.evaluate((id) => {
    const input = document.querySelector(`[data-testid="${id}"]`);
    if (!(input instanceof HTMLInputElement)) throw new Error(`no file input ${id}`);
    const data = new DataTransfer();
    for (const file of (window as unknown as FilesWindow).testFiles) data.items.add(file);
    input.files = data.files;
    (window as unknown as FilesWindow).testFiles = [];
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, testId);
