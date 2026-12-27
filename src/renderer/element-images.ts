import { elementFileProblem } from '../shared/elements/validate';
import { elementPack, elementUrl } from './assets/elements/elements';
import type { AssetStore, Bitmap } from './asset-store';

const files = new Map(elementPack.elements.map(({ id, file }) => [id, file]));

// The files are the app's own, which the content security policy allows as 'self'.
const readBundled = async (file: string): Promise<Uint8Array<ArrayBuffer>> => new Uint8Array(await (await fetch(elementUrl(file) ?? '')).arrayBuffer());

/**
 * Serves the store's elements and adds a bundled one the first time it is drawn. The store then keeps its file, and its decoded
 * picture (4 MB) under the same bound as every other image: the cache size plus what the last draw used.
 */
export const elementImages = <B extends Bitmap>(assets: AssetStore<B>, read = readBundled): AssetStore<B>['element'] => {
  const loading = new Map<string, Promise<void>>();
  // One at a time: loaded together, the objects of a slide hold more memory at the peak.
  let last: Promise<void> = Promise.resolve();

  const load = async (id: string, file: string): Promise<void> => {
    const bytes = await read(file);
    const problem = elementFileProblem(file, bytes);
    if (problem) throw new Error(`${file}: ${problem}`);
    const added = await assets.addElement(elementPack.id, id, bytes);
    if (!added.ok) throw new Error(`${file}: ${added.error}`);
  };

  return async (packId, elementId, recolour) => {
    const file = packId === elementPack.id ? files.get(elementId) : undefined;
    if (file !== undefined) {
      let ready = loading.get(elementId);
      if (!ready) {
        ready = last.then(() => load(elementId, file));
        loading.set(elementId, ready);
        last = ready.catch(() => undefined);
      }
      try {
        await ready;
      } catch (error) {
        loading.delete(elementId);
        throw error;
      }
    }
    return assets.element(packId, elementId, recolour);
  };
};
