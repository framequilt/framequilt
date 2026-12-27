import { describe, expect, it, vi } from 'vitest';
import { elementPack } from '../../../src/renderer/assets/elements/elements';
import { createAssetStore, type Bitmap } from '../../../src/renderer/asset-store';
import { elementImages } from '../../../src/renderer/element-images';

const [first, second] = elementPack.elements;
if (!first || !second) throw new Error('The bundled pack needs two elements');

// A lossless WebP header of 8 x 8; `salt` makes each file its own image.
const webp = (salt: number): Uint8Array<ArrayBuffer> => new Uint8Array([...new TextEncoder().encode('RIFF'), 0, 0, 0, 0, ...new TextEncoder().encode('WEBPVP8L'), 0, 0, 0, 0, 0x2f, 7, 0xc0, 1, 0, salt, 0, 0, 0, 0]);

const setUp = (cacheBytes?: number) => {
  const decode = vi.fn((): Promise<Bitmap> => Promise.resolve({ width: 8, height: 8, close: () => undefined }));
  const read = vi.fn((file: string) => Promise.resolve(webp(file === first.file ? 1 : 2)));
  const assets = createAssetStore(decode, cacheBytes);
  return { decode, read, assets, element: elementImages(assets, read) };
};

describe('elementImages', () => {
  it('reads and decodes a bundled element once, also when asked for at the same time', async () => {
    const { element, read, decode } = setUp();
    const [a, b] = await Promise.all([element(elementPack.id, first.id), element(elementPack.id, first.id)]);
    expect(a).toMatchObject({ width: 8, height: 8 });
    expect(b).toBe(a);
    expect(await element(elementPack.id, first.id)).toBe(a);
    expect(read.mock.calls).toEqual([[first.file]]);
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it('keeps no more decoded pictures than the store allows and decodes a dropped one from its kept bytes', async () => {
    const { element, read, decode, assets } = setUp(8 * 8 * 4);
    await element(elementPack.id, first.id);
    assets.trim();
    await element(elementPack.id, second.id);
    assets.trim();
    expect(await element(elementPack.id, first.id)).not.toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    expect(decode.mock.calls.length).toBeGreaterThan(2);
  });

  it('decodes each element of one draw once, also past the cache size, and reads one after another', async () => {
    const { element, read, decode } = setUp(0);
    let reading = 0;
    let most = 0;
    read.mockImplementation(async (file) => {
      most = Math.max(most, (reading += 1));
      await Promise.resolve();
      reading -= 1;
      return webp(file === first.file ? 1 : 2);
    });
    const pictures = await Promise.all([element(elementPack.id, first.id), element(elementPack.id, second.id)]);
    expect(pictures).toMatchObject([{ width: 8 }, { width: 8 }]);
    expect(decode).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
  });

  it('loads the next element after one that failed', async () => {
    const { element, read } = setUp();
    read.mockRejectedValueOnce(new Error('gone'));
    const [failed, next] = await Promise.allSettled([element(elementPack.id, first.id), element(elementPack.id, second.id)]);
    expect(failed.status).toBe('rejected');
    expect(next).toMatchObject({ status: 'fulfilled', value: { width: 8 } });
  });

  it('passes a recolouring on to the store', async () => {
    const { element } = setUp();
    const red: Bitmap = { width: 8, height: 8, close: () => undefined };
    expect(await element(elementPack.id, first.id, { key: 'red', apply: () => red })).toBe(red);
  });

  it('gives null for an unknown element or pack without reading a file', async () => {
    const { element, read } = setUp();
    expect(await element(elementPack.id, 'no-such-element')).toBeNull();
    expect(await element('com.example.other', first.id)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('serves elements other code added to the store', async () => {
    const { element, assets } = setUp();
    await assets.addElement('com.example.other', 'buoy', webp(3));
    expect(await element('com.example.other', 'buoy')).toMatchObject({ width: 8 });
  });

  it('rejects a file that is not what its name says, and reads it again the next time', async () => {
    const { element, read } = setUp();
    read.mockResolvedValueOnce(new TextEncoder().encode('<svg/>'));
    await expect(element(elementPack.id, first.id)).rejects.toThrow(`${first.file}: not what its name says`);
    expect(await element(elementPack.id, first.id)).not.toBeNull();
  });
});
