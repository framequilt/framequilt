import type { Page } from '@playwright/test';
import type { Asset } from '../../src/shared/model/types';
import { assetStore, editorStore } from './launch';

/**
 * `detail` draws translucent discs over the base colour so the PNG does not shrink to almost nothing; 0 gives a flat colour.
 * `noise` fills that many rows at the top with seeded noise, which PNG cannot compress, to make large files.
 */
export type Picture = { width: number; height: number; colour: string; detail: number; noise?: number };

/** Draws each picture in the page, adds its PNG bytes through the asset store and the project, and returns the assets with the milliseconds `add` took. */
export const addPictures = async (page: Page, pictures: Picture[]): Promise<{ assets: Asset[]; addMs: number[] }> => {
  const assets = await assetStore(page);
  const store = await editorStore(page);
  return page.evaluate(
    async ({ assets: assetsInPage, store: editor, pictures: list }) => {
      const added: Asset[] = [];
      const addMs: number[] = [];
      for (const picture of list) {
        // On the CPU, so drawing the test pictures leaves no textures in the GPU process to count against the app.
        const context = new OffscreenCanvas(picture.width, picture.height).getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('no 2D context');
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
          let seed = 2_463_534_242 + added.length;
          for (let i = 0; i < band.data.length; i += 1) {
            seed ^= seed << 13;
            seed ^= seed >>> 17;
            seed ^= seed << 5;
            band.data[i] = i % 4 === 3 ? 255 : seed & 255;
          }
          context.putImageData(band, 0, 0);
        }
        const bytes = new Uint8Array(await (await context.canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
        const started = performance.now();
        const result = await assetsInPage.add(bytes);
        addMs.push(performance.now() - started);
        if (!result.ok) throw new Error(result.error);
        editor.dispatch({ type: 'addAsset', asset: result.asset });
        added.push(result.asset);
      }
      return { assets: added, addMs };
    },
    { assets, store, pictures },
  );
};
