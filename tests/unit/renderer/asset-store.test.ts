import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assetErrors, assetLimits, createAssetStore, type Bitmap } from '../../../src/renderer/asset-store';
import { imageSize, type ImageFormat, type PixelSize } from '../../../src/renderer/image-bytes';
import catalog from '../../../src/shared/locales/en.json';

const u32be = (value: number): number[] => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
// A PNG header; `salt` changes the bytes, and so the hash, without changing the size.
const png = (width: number, height: number, salt = 0): Uint8Array<ArrayBuffer> =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32be(13), 0x49, 0x48, 0x44, 0x52, ...u32be(width), ...u32be(height), 8, 6, 0, 0, 0, ...u32be(salt)]);
const svg = (body: string, size = 'width="20" height="10"'): Uint8Array<ArrayBuffer> => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" ${size}>${body}</svg>`);

type FakeBitmap = Bitmap & { closed: boolean };

// Decodes to a bitmap of the header size, or fails as the browser would for a broken header.
const fakeDecoder = () => {
  const decoded: { format: ImageFormat; bitmap: FakeBitmap }[] = [];
  const decode = async (blob: Blob, format: ImageFormat, size: PixelSize): Promise<FakeBitmap> => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (!imageSize(bytes, format) || bytes.at(-1) === 0xee) throw new Error('cannot decode');
    const bitmap: FakeBitmap = {
      ...size,
      closed: false,
      close: () => {
        bitmap.closed = true;
      },
    };
    decoded.push({ format, bitmap });
    return bitmap;
  };
  return { decode, decoded };
};

describe('asset store', () => {
  it('names an image by the lowercase hex SHA-256 of its bytes and records its format and pixel size', async () => {
    const bytes = png(1290, 2796);
    const store = createAssetStore(fakeDecoder().decode);
    const added = await store.add(bytes);
    expect(added).toEqual({ ok: true, asset: { sha256: createHash('sha256').update(bytes).digest('hex'), ext: 'png', kind: 'image', width: 1290, height: 2796 } });
  });

  it('gives the same asset for the same bytes and decodes them once', async () => {
    const { decode, decoded } = fakeDecoder();
    const store = createAssetStore(decode);
    const [first, second] = await Promise.all([store.add(png(10, 10)), store.add(png(10, 10))]);
    const third = await store.add(png(10, 10));
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(decoded).toHaveLength(1);
  });

  it('serves the decoded bitmap by hash, and nothing for an unknown hash', async () => {
    const store = createAssetStore(fakeDecoder().decode);
    const added = await store.add(png(30, 40));
    if (!added.ok) throw new Error(added.error);
    expect(await store.image(added.asset.sha256)).toMatchObject({ width: 30, height: 40 });
    expect(await store.image('0'.repeat(64))).toBeNull();
  });

  it.each([
    ['a file over the size cap', new Uint8Array(assetLimits.fileBytes + 1), 'file-too-large'],
    ['an image over the pixel cap', png(8000, 5001), 'too-many-pixels'],
    ['an image with a side over the cap', png(assetLimits.side + 1, 100), 'too-many-pixels'],
    ['an image with no pixels', png(0, 100), 'unreadable'],
    ['a GIF', new TextEncoder().encode('GIF89a\x01\x00\x01\x00'), 'unsupported-format'],
    ['an SVG', svg('<rect width="20" height="10"/>'), 'svg-not-supported'],
    ['an SVG with a script', svg('<script>top.ran = 1</script>'), 'svg-not-supported'],
    ['an SVG that is not valid UTF-8', new Uint8Array([...svg('<text>'), 0xff, 0xfe, ...new TextEncoder().encode('</text></svg>')]), 'svg-not-supported'],
  ])('refuses %s before decoding it', async (_name, bytes, error) => {
    const { decode, decoded } = fakeDecoder();
    expect(await createAssetStore(decode).add(bytes)).toEqual({ ok: false, error });
    expect(decoded).toHaveLength(0);
  });

  it('keeps an 8K image under the pixel cap', async () => {
    expect(await createAssetStore(fakeDecoder().decode).add(png(7680, 4320))).toMatchObject({ ok: true });
  });

  it('returns an error for each bad file of a batch and still adds the others', async () => {
    const store = createAssetStore(fakeDecoder().decode);
    const results = await Promise.all([store.add(png(10, 10, 1)), store.add(svg('')), store.add(png(10, 10, 0xee)), store.add(png(10, 10, 2))]);
    expect(results.map((result) => (result.ok ? 'added' : result.error))).toEqual(['added', 'svg-not-supported', 'unreadable', 'added']);
  });

  it('refuses a decoded bitmap larger than the pixel cap and closes it', async () => {
    const big: FakeBitmap = { width: assetLimits.side + 1, height: 1, closed: false, close: () => { big.closed = true; } };
    expect(await createAssetStore(() => Promise.resolve(big)).add(png(10, 10))).toEqual({ ok: false, error: 'too-many-pixels' });
    expect(big.closed).toBe(true);
  });

  it('allows adding bytes again after they failed to decode', async () => {
    let fail = true;
    const { decode } = fakeDecoder();
    const store = createAssetStore(async (blob: Blob, format: ImageFormat, size: PixelSize) => {
      if (fail) throw new Error('busy');
      return decode(blob, format, size);
    });
    expect(await store.add(png(5, 5))).toEqual({ ok: false, error: 'unreadable' });
    fail = false;
    expect(await store.add(png(5, 5))).toMatchObject({ ok: true });
  });

  it('closes the oldest bitmaps past the cache size as images are added, without waiting for a draw', async () => {
    const { decode, decoded } = fakeDecoder();
    // Room for two 100 x 100 bitmaps.
    const store = createAssetStore(decode, 2 * 100 * 100 * 4);
    for (const salt of [1, 2, 3]) await store.add(png(100, 100, salt));
    expect(decoded.map((entry) => entry.bitmap.closed)).toEqual([true, false, false]);
  });

  it('closes bitmaps not asked for since the last trim, oldest first, past the cache size, and decodes them again when asked', async () => {
    const { decode, decoded } = fakeDecoder();
    const store = createAssetStore(decode, 2 * 100 * 100 * 4);
    const hashes: string[] = [];
    for (const salt of [1, 2, 3]) {
      const added = await store.add(png(100, 100, salt));
      if (added.ok) hashes.push(added.asset.sha256);
    }
    const [first = '', second = '', third = ''] = hashes;
    expect(await store.image(third)).toBe(decoded[2]?.bitmap);
    await store.image(first);
    store.trim();
    expect(decoded.map((entry) => entry.bitmap.closed)).toEqual([true, true, false, false]);
    expect(await store.image(second)).toMatchObject({ width: 100, closed: false });
    expect(decoded).toHaveLength(5);
  });

  it('keeps every bitmap asked for since the last trim, however large, and lets it go at a later trim', async () => {
    const { decode } = fakeDecoder();
    const store = createAssetStore(decode, 0);
    const added = await Promise.all([store.add(png(100, 100, 1)), store.add(png(100, 100, 2)), store.add(png(100, 100, 3))]);
    const [first = '', second = ''] = added.map((result) => (result.ok ? result.asset.sha256 : ''));
    const firstBitmap = await store.image(first);
    const secondBitmap = await store.image(second);
    store.trim();
    expect([firstBitmap?.closed, secondBitmap?.closed]).toEqual([false, false]);
    await store.image(second);
    store.trim();
    expect([firstBitmap?.closed, secondBitmap?.closed]).toEqual([true, false]);
  });

  describe('retain', () => {
    const addAll = async (store: ReturnType<typeof createAssetStore<FakeBitmap>>, salts: number[]): Promise<string[]> =>
      (await Promise.all(salts.map((salt) => store.add(png(10, 10, salt))))).map((result) => (result.ok ? result.asset.sha256 : ''));

    it('closes the bitmap of an image the project no longer has, keeping its bytes while undo can bring it back', async () => {
      const store = createAssetStore(fakeDecoder().decode);
      const [a = '', b = ''] = await addAll(store, [1, 2]);
      const bitmap = await store.image(b);
      store.trim();
      store.retain(new Set([a, b]), new Set());
      store.retain(new Set([a]), new Set([b]));
      expect(bitmap?.closed).toBe(true);
      expect(store.fileBytes(b)).toBeGreaterThan(0);
      expect(await store.image(b)).toMatchObject({ width: 10, closed: false });
    });

    it('frees the bytes of an image neither the project nor undo uses', async () => {
      const store = createAssetStore(fakeDecoder().decode);
      const [a = '', b = ''] = await addAll(store, [1, 2]);
      store.retain(new Set([a, b]), new Set());
      store.retain(new Set([a]), new Set());
      expect(store.fileBytes(b)).toBe(0);
      expect(await store.image(b)).toBeNull();
      expect(await store.image(a)).not.toBeNull();
    });

    it('keeps an image that was added but has not reached the project yet', async () => {
      const store = createAssetStore(fakeDecoder().decode);
      const [a = ''] = await addAll(store, [1]);
      store.retain(new Set(), new Set());
      expect(await store.image(a)).not.toBeNull();
    });

    it('never closes a bitmap a draw asked for since the last trim', async () => {
      const store = createAssetStore(fakeDecoder().decode);
      const [a = ''] = await addAll(store, [1]);
      store.retain(new Set([a]), new Set());
      const bitmap = await store.image(a);
      store.retain(new Set(), new Set());
      expect(bitmap?.closed).toBe(false);
      expect(store.fileBytes(a)).toBe(0);
    });

    it('keeps the images of bundled elements', async () => {
      const store = createAssetStore(fakeDecoder().decode);
      await store.addElement('dev.example.pack', 'leaf', png(64, 32));
      store.retain(new Set(), new Set());
      expect(await store.element('dev.example.pack', 'leaf')).toMatchObject({ width: 64, closed: false });
    });
  });

  it('serves a bundled element image by pack and element id', async () => {
    const store = createAssetStore(fakeDecoder().decode);
    expect(await store.addElement('dev.example.pack', 'leaf', png(64, 32))).toMatchObject({ ok: true });
    expect(await store.element('dev.example.pack', 'leaf')).toMatchObject({ width: 64, height: 32 });
    expect(await store.element('dev.example.pack', 'other')).toBeNull();
    expect(await store.element('dev.example', 'pack\nleaf')).toBeNull();
  });

  it('has a message for every way adding can fail', () => {
    for (const error of assetErrors) expect(catalog).toHaveProperty([`asset-error.${error}`]);
  });
});
