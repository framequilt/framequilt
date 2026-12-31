import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { assetErrors, assetLimits, createAssetStore, thumbnailCacheBytes, thumbnailSide, type Bitmap } from '../../../src/renderer/asset-store';
import { imageSize, sniffFormat, type ImageFormat, type PixelSize } from '../../../src/shared/image-bytes';
import type { HeicPicture, Result, SvgRaster } from '../../../src/shared/ipc';
import catalog from '../../../src/shared/locales/en.json';

const u32be = (value: number): number[] => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
// A PNG header; `salt` changes the bytes, and so the hash, without changing the size.
const png = (width: number, height: number, salt = 0): Uint8Array<ArrayBuffer> =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32be(13), 0x49, 0x48, 0x44, 0x52, ...u32be(width), ...u32be(height), 8, 6, 0, 0, 0, ...u32be(salt)]);
const svg = (body: string, size = 'width="20" height="10"'): Uint8Array<ArrayBuffer> => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" ${size}>${body}</svg>`);

const box = (type: string, ...content: number[][]): number[] => [...u32be(content.flat().length + 8), ...new TextEncoder().encode(type), ...content.flat()];
// The header of a HEIC file; `salt` changes the hash.
const heic = (width: number, height: number, salt = 0): Uint8Array<ArrayBuffer> =>
  new Uint8Array([
    ...box('ftyp', [...new TextEncoder().encode('heic')], u32be(0)),
    ...box('meta', u32be(0), box('iprp', box('ipco', box('ispe', u32be(0), u32be(width), u32be(height))))),
    ...box('mdat', u32be(salt)),
  ]);

type FakeBitmap = Bitmap & { closed: boolean };

// Decodes to a bitmap of the header size, or of `fit` when asked to shrink, or fails as the browser would for a broken header.
const fakeDecoder = () => {
  const decoded: { format: ImageFormat; size: PixelSize; fit: PixelSize | undefined; bitmap: FakeBitmap }[] = [];
  const decode = async (blob: Blob, fit?: PixelSize): Promise<FakeBitmap> => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const format = sniffFormat(bytes);
    if (!format || format === 'svg' || format === 'heic') throw new Error('cannot decode');
    const size = imageSize(bytes, format);
    if (!size || bytes.at(-1) === 0xee) throw new Error('cannot decode');
    const bitmap: FakeBitmap = {
      ...(fit ?? size),
      closed: false,
      close: () => {
        bitmap.closed = true;
      },
    };
    decoded.push({ format, size, fit, bitmap });
    return bitmap;
  };
  return { decode, decoded };
};

// Answers every drawing with `answer` and records the SVG text it was asked to draw.
const fakeRasteriser = (answer: () => Result<SvgRaster>) => {
  const drawn: string[] = [];
  const rasterise = (bytes: Uint8Array<ArrayBuffer>): Promise<Result<SvgRaster>> => {
    drawn.push(new TextDecoder().decode(bytes));
    return Promise.resolve(answer());
  };
  return { rasterise, drawn };
};
const raster = (bytes: Uint8Array<ArrayBuffer>, width: number, height: number): Result<SvgRaster> => ({ ok: true, value: { png: bytes, width, height } });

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
    ['an SVG, when the store has nothing to draw it with', svg('<rect width="20" height="10"/>'), 'svg-not-drawn'],
    ['a HEIC picture, when the store has nothing to decode it with', heic(20, 10), 'heic-no-decoder'],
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
    expect(results.map((result) => (result.ok ? 'added' : result.error))).toEqual(['added', 'svg-not-drawn', 'unreadable', 'added']);
  });

  describe('SVG', () => {
    it('adds the PNG the rasteriser draws as a PNG asset and never decodes the SVG', async () => {
      const drawing = png(2048, 1024);
      const { decode, decoded } = fakeDecoder();
      const { rasterise, drawn } = fakeRasteriser(() => raster(drawing, 2048, 1024));
      const added = await createAssetStore(decode, undefined, undefined, rasterise).add(svg('<rect width="20" height="10"/>'));
      expect(added).toEqual({ ok: true, asset: { sha256: createHash('sha256').update(drawing).digest('hex'), ext: 'png', kind: 'image', width: 2048, height: 1024 } });
      expect(drawn).toEqual([new TextDecoder().decode(svg('<rect width="20" height="10"/>'))]);
      expect(decoded.map(({ format }) => format)).toEqual(['png']);
    });

    it('gives the same asset for the same SVG bytes and draws them once', async () => {
      const { rasterise, drawn } = fakeRasteriser(() => raster(png(2048, 1024), 2048, 1024));
      const store = createAssetStore(fakeDecoder().decode, undefined, undefined, rasterise);
      const [first, second] = await Promise.all([store.add(svg('')), store.add(svg(''))]);
      const third = await store.add(svg(''));
      expect(second).toEqual(first);
      expect(third).toEqual(first);
      expect(drawn).toHaveLength(1);
    });

    it('sends an SVG that is not valid UTF-8 to be drawn as the bytes it is', async () => {
      const bytes = new Uint8Array([...svg('<text>').subarray(0, -6), 0xff, 0xfe, ...new TextEncoder().encode('</text></svg>')]);
      const sent: Uint8Array[] = [];
      const rasterise = (given: Uint8Array<ArrayBuffer>): Promise<Result<SvgRaster>> => {
        sent.push(given);
        return Promise.resolve(raster(png(2048, 1024), 2048, 1024));
      };
      expect(await createAssetStore(fakeDecoder().decode, undefined, undefined, rasterise).add(bytes)).toMatchObject({ ok: true });
      expect(sent).toEqual([bytes]);
    });

    it('draws an SVG again once the project has let go of its picture', async () => {
      const { rasterise, drawn } = fakeRasteriser(() => raster(png(2048, 1024), 2048, 1024));
      const store = createAssetStore(fakeDecoder().decode, undefined, undefined, rasterise);
      const added = await store.add(svg(''));
      if (!added.ok) throw new Error(added.error);
      store.retain(new Set([added.asset.sha256]), new Set());
      store.retain(new Set(), new Set());
      expect(await store.add(svg(''))).toEqual(added);
      expect(drawn).toHaveLength(2);
    });

    it.each([
      ['too large', { ok: true, value: { refused: 'too-large' } }, 'svg-not-drawn'],
      ['too slow', { ok: true, value: { refused: 'too-slow' } }, 'svg-too-slow'],
      ['busy with other drawings', { ok: true, value: { refused: 'busy' } }, 'svg-busy'],
      ['not drawable', { ok: true, value: { refused: 'not-drawable' } }, 'unreadable'],
      ['refused by the main process', { ok: false, error: { code: 'invalid-payload', message: 'no' } }, 'unreadable'],
      ['answered with an SVG instead of a PNG', raster(svg(''), 20, 10), 'unreadable'],
      ['answered with a PNG over the file size cap', raster(new Uint8Array([...png(4096, 4096), ...new Uint8Array(assetLimits.fileBytes)]), 4096, 4096), 'svg-not-drawn'],
      ['answered with a picture over the pixel cap', raster(png(assetLimits.side + 1, 10), assetLimits.side + 1, 10), 'too-many-pixels'],
    ] as const)('refuses an SVG the rasteriser found %s', async (_name, answer, error) => {
      const { rasterise } = fakeRasteriser(() => answer);
      expect(await createAssetStore(fakeDecoder().decode, undefined, undefined, rasterise).add(svg(''))).toEqual({ ok: false, error });
    });

    it('refuses an SVG as unreadable when the rasteriser throws', async () => {
      const store = createAssetStore(fakeDecoder().decode, undefined, undefined, () => Promise.reject(new Error('gone')));
      expect(await store.add(svg(''))).toEqual({ ok: false, error: 'unreadable' });
    });
  });

  describe('HEIC', () => {
    // Answers every file with `answer` and counts them.
    const storeWith = (answer: () => Result<HeicPicture>) => {
      const asked: Uint8Array[] = [];
      const store = createAssetStore(fakeDecoder().decode, undefined, undefined, undefined, (bytes) => {
        asked.push(bytes);
        return Promise.resolve(answer());
      });
      return { store, asked };
    };

    it('adds the decoded picture as a PNG asset', async () => {
      const picture = png(4032, 3024);
      const { store, asked } = storeWith(() => ({ ok: true, value: { png: picture } }));
      expect(await store.add(heic(4032, 3024))).toEqual({ ok: true, asset: { sha256: createHash('sha256').update(picture).digest('hex'), ext: 'png', kind: 'image', width: 4032, height: 3024 } });
      expect(asked).toEqual([heic(4032, 3024)]);
    });

    it('gives the same asset for the same file and decodes it once', async () => {
      const { store, asked } = storeWith(() => ({ ok: true, value: { png: png(40, 30) } }));
      const [first, second] = await Promise.all([store.add(heic(40, 30)), store.add(heic(40, 30))]);
      expect(first).toMatchObject({ ok: true });
      expect(second).toEqual(first);
      expect(await store.add(heic(40, 30))).toEqual(first);
      expect(asked).toHaveLength(1);
    });

    it.each([
      ['a stated size over the pixel cap', heic(assetLimits.side, assetLimits.side), 'too-many-pixels'],
      ['a stated size of zero', heic(0, 30), 'unreadable'],
    ])('refuses %s before it is sent to be decoded', async (_name, bytes, error) => {
      const { store, asked } = storeWith(() => ({ ok: true, value: { png: png(40, 30) } }));
      expect(await store.add(bytes)).toEqual({ ok: false, error });
      expect(asked).toHaveLength(0);
    });

    it.each([
      ['over the file size cap', { ok: true, value: { refused: 'file-too-large' } }, 'file-too-large'],
      ['over the pixel cap', { ok: true, value: { refused: 'too-many-pixels' } }, 'too-many-pixels'],
      ['damaged', { ok: true, value: { refused: 'unreadable' } }, 'unreadable'],
      ['impossible to decode on this system', { ok: true, value: { refused: 'no-decoder' } }, 'heic-no-decoder'],
      ['too slow', { ok: true, value: { refused: 'too-slow' } }, 'heic-too-slow'],
      ['busy with other pictures', { ok: true, value: { refused: 'busy' } }, 'heic-busy'],
      ['too large as a PNG', { ok: true, value: { refused: 'png-too-large' } }, 'heic-too-large'],
      ['refused by the main process', { ok: false, error: { code: 'internal', message: 'no' } }, 'unreadable'],
      ['answered with a HEIC file instead of a PNG', { ok: true, value: { png: heic(40, 30) } }, 'unreadable'],
      ['answered with a PNG over the file size cap', { ok: true, value: { png: new Uint8Array([...png(40, 30), ...new Uint8Array(assetLimits.fileBytes)]) } }, 'heic-too-large'],
    ] as const)('refuses a picture that is %s', async (_name, answer, error) => {
      expect(await storeWith(() => answer).store.add(heic(40, 30))).toEqual({ ok: false, error });
    });

    it('returns an error for a refused picture of a batch and still adds the others', async () => {
      const { store } = storeWith(() => ({ ok: true, value: { refused: 'no-decoder' } }));
      const results = await Promise.all([store.add(png(10, 10, 1)), store.add(heic(40, 30)), store.add(png(10, 10, 2))]);
      expect(results.map((result) => (result.ok ? 'added' : result.error))).toEqual(['added', 'heic-no-decoder', 'added']);
    });
  });

  it('refuses a decoded bitmap larger than the pixel cap and closes it', async () => {
    const big: FakeBitmap = { width: assetLimits.side + 1, height: 1, closed: false, close: () => { big.closed = true; } };
    expect(await createAssetStore(() => Promise.resolve(big)).add(png(10, 10))).toEqual({ ok: false, error: 'too-many-pixels' });
    expect(big.closed).toBe(true);
  });

  it('returns an error instead of throwing when hashing the bytes fails', async () => {
    const digest = vi.spyOn(crypto.subtle, 'digest').mockRejectedValueOnce(new Error('no digest'));
    try {
      expect(await createAssetStore(fakeDecoder().decode).add(png(10, 10))).toEqual({ ok: false, error: 'unreadable' });
    } finally {
      digest.mockRestore();
    }
  });

  it.each([
    ['a tall phone screenshot', 1290, 2796, { width: Math.round((1290 * thumbnailSide) / 2796), height: thumbnailSide }],
    ['a wide picture', 4000, 1000, { width: thumbnailSide, height: thumbnailSide / 4 }],
    ['a picture smaller than the thumbnail, which keeps its size', 100, 50, { width: 100, height: 50 }],
  ])('makes the thumbnail of %s once, within the thumbnail size and with the aspect kept', async (_name, width, height, expected) => {
    const { decode, decoded } = fakeDecoder();
    const store = createAssetStore(decode);
    const added = await store.add(png(width, height));
    if (!added.ok) throw new Error(added.error);
    const thumbnail = await store.thumbnail(added.asset.sha256);
    expect(thumbnail).toMatchObject(expected);
    expect(await store.thumbnail(added.asset.sha256)).toBe(thumbnail);
    expect(decoded.filter((entry) => entry.fit !== undefined)).toHaveLength(1);
  });

  it('keeps all thumbnails together under one cap, closing the least recently used and making one again when it is asked for', async () => {
    const { decode, decoded } = fakeDecoder();
    const store = createAssetStore(decode);
    const fitting = Math.floor(thumbnailCacheBytes / (thumbnailSide * thumbnailSide * 4));
    const hashes: string[] = [];
    for (let salt = 0; salt < fitting + 2; salt += 1) {
      const added = await store.add(png(1000, 1000, salt));
      if (!added.ok) throw new Error(added.error);
      hashes.push(added.asset.sha256);
    }
    const thumbnails = [];
    for (const hash of hashes) thumbnails.push(await store.thumbnail(hash));
    const open = thumbnails.filter((thumbnail) => thumbnail && !thumbnail.closed);
    expect(open.length * thumbnailSide * thumbnailSide * 4).toBeLessThanOrEqual(thumbnailCacheBytes);
    expect(thumbnails.slice(0, 2).map((thumbnail) => thumbnail?.closed)).toEqual([true, true]);
    expect(thumbnails.at(-1)?.closed).toBe(false);
    const made = decoded.length;
    const again = await store.thumbnail(hashes[0] ?? '');
    expect(again).not.toBe(thumbnails[0]);
    expect(again?.closed).toBe(false);
    expect(decoded).toHaveLength(made + 1);
  });

  it('makes thumbnails one at a time, since each one first decodes the whole picture', async () => {
    const { decode } = fakeDecoder();
    let running = 0;
    let most = 0;
    const store = createAssetStore(async (blob: Blob, fit?: PixelSize) => {
      if (fit) running += 1;
      most = Math.max(most, running);
      try {
        return await decode(blob, fit);
      } finally {
        if (fit) running -= 1;
      }
    });
    const hashes: string[] = [];
    for (let salt = 0; salt < 4; salt += 1) {
      const added = await store.add(png(1290, 2796, salt));
      if (!added.ok) throw new Error(added.error);
      hashes.push(added.asset.sha256);
    }
    const thumbnails = await Promise.all(hashes.map((hash) => store.thumbnail(hash)));
    expect(thumbnails.every((thumbnail) => thumbnail !== null)).toBe(true);
    expect(most).toBe(1);
  });

  it('makes thumbnails from a small copy taken when the image is added, so the whole picture is not decoded again for one', async () => {
    const { decode, decoded } = fakeDecoder();
    const shrink = (_bitmap: FakeBitmap, fit: PixelSize) => Promise.resolve(new Blob([png(fit.width, fit.height, 7)]));
    const store = createAssetStore(decode, undefined, shrink);
    const fitting = Math.floor(thumbnailCacheBytes / (thumbnailSide * thumbnailSide * 4));
    const hashes: string[] = [];
    for (let salt = 0; salt < fitting + 1; salt += 1) {
      const added = await store.add(png(1000, 1000, salt));
      if (!added.ok) throw new Error(added.error);
      hashes.push(added.asset.sha256);
    }
    for (const hash of hashes) await store.thumbnail(hash);
    expect(await store.thumbnail(hashes[0] ?? '')).toMatchObject({ width: thumbnailSide, height: thumbnailSide, closed: false });
    expect(decoded.filter((entry) => entry.size.width === 1000)).toHaveLength(hashes.length);
  });

  it('gives no thumbnail for an image it does not hold', async () => {
    expect(await createAssetStore(fakeDecoder().decode).thumbnail('0'.repeat(64))).toBeNull();
  });

  it('allows adding bytes again after they failed to decode', async () => {
    let fail = true;
    const { decode } = fakeDecoder();
    const store = createAssetStore(async (blob: Blob) => {
      if (fail) throw new Error('busy');
      return decode(blob);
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

  it.each([
    ['keeps two 1320 by 2868 screenshots', 2, 1320, 2868, false],
    ['closes a 4K screenshot', 1, 2160, 3840, true],
  ])('%s once the draws have stopped, and keeps them until then, with the cache sizes the app uses', async (_name, count, width, height, closed) => {
    const store = createAssetStore(fakeDecoder().decode);
    const shown: (FakeBitmap | null)[] = [];
    for (let salt = 0; salt < count; salt += 1) {
      const added = await store.add(png(width, height, salt));
      if (added.ok) shown.push(await store.image(added.asset.sha256));
    }
    for (let draw = 0; draw < 2; draw += 1) {
      store.trim();
      expect(shown.map((bitmap) => bitmap?.closed)).toEqual(Array.from({ length: count }, () => false));
    }
    store.trim(true);
    expect(shown.map((bitmap) => bitmap?.closed)).toEqual(Array.from({ length: count }, () => closed));
  });

  it('keeps a 4K screenshot through the trim after the draw of a slide with another picture', async () => {
    const { decode, decoded } = fakeDecoder();
    const store = createAssetStore(decode);
    const [screenshot, icon] = [await store.add(png(2160, 3840)), await store.add(png(256, 256))];
    if (!screenshot.ok || !icon.ok) throw new Error('not added');
    for (const { asset } of [screenshot, icon, screenshot, icon]) {
      await store.image(asset.sha256);
      store.trim();
    }
    expect(decoded.map(({ size, bitmap }) => [size.width, bitmap.closed])).toEqual([[2160, false], [256, false]]);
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

    it('closes the thumbnail with the bytes once neither the project nor undo uses the image', async () => {
      const store = createAssetStore(fakeDecoder().decode);
      const [a = ''] = await addAll(store, [1]);
      const thumbnail = await store.thumbnail(a);
      store.retain(new Set([a]), new Set());
      store.retain(new Set(), new Set([a]));
      expect(thumbnail?.closed).toBe(false);
      store.retain(new Set(), new Set());
      await vi.waitFor(() => {
        expect(thumbnail?.closed).toBe(true);
      });
      expect(await store.thumbnail(a)).toBeNull();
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

  describe('a recoloured element', () => {
    const setUp = async (cacheBytes?: number) => {
      const { decode, decoded } = fakeDecoder();
      const store = createAssetStore(decode, cacheBytes);
      await store.addElement('dev.example.pack', 'leaf', png(100, 100));
      const made: FakeBitmap[] = [];
      const recolour = (key: string) => ({
        key,
        apply: ({ width, height }: FakeBitmap): FakeBitmap => {
          const picture: FakeBitmap = { width, height, closed: false, close: () => { picture.closed = true; } };
          made.push(picture);
          return picture;
        },
      });
      const leaf = (key: string) => store.element('dev.example.pack', 'leaf', recolour(key));
      return { store, decoded, made, leaf };
    };

    it('is made once for each colour, also when asked for at the same time', async () => {
      const { store, made, leaf } = await setUp();
      const [red, again, blue] = await Promise.all([leaf('red'), leaf('red'), leaf('blue')]);
      expect(again).toBe(red);
      expect(blue).not.toBe(red);
      expect(await leaf('red')).toBe(red);
      expect(made).toHaveLength(2);
      expect(await store.element('dev.example.pack', 'leaf')).not.toBe(red);
    });

    it('counts towards the cache size with the other bitmaps, and is made again after it was closed', async () => {
      // Room for one 100 x 100 bitmap.
      const { store, decoded, made, leaf } = await setUp(100 * 100 * 4);
      await leaf('red');
      store.trim();
      expect(made[0]?.closed).toBe(false);
      await leaf('blue');
      store.trim();
      store.trim();
      expect([decoded[0]?.bitmap.closed, made[0]?.closed, made[1]?.closed]).toEqual([true, true, false]);
      expect(await leaf('red')).toMatchObject({ width: 100, closed: false });
      expect(made).toHaveLength(3);
    });

    it('is drawn again without the bitmap it was made from', async () => {
      const { store, decoded, leaf } = await setUp(0);
      const red = await leaf('red');
      store.trim();
      expect(await leaf('red')).toBe(red);
      store.trim();
      expect(await leaf('red')).toMatchObject({ closed: false });
      expect(decoded[0]?.bitmap.closed).toBe(true);
      expect(decoded).toHaveLength(1);
    });

    it('outlives the bitmaps it and the others were made from when space runs out', async () => {
      const { decode, decoded } = fakeDecoder();
      // Room for three of the five bitmaps.
      const store = createAssetStore(decode, 3 * 100 * 102 * 4);
      const made: FakeBitmap[] = [];
      const apply = ({ width, height }: FakeBitmap): FakeBitmap => {
        const picture: FakeBitmap = { width, height, closed: false, close: () => { picture.closed = true; } };
        made.push(picture);
        return picture;
      };
      for (const [index, id] of ['leaf', 'star', 'plain'].entries()) await store.addElement('dev.example.pack', id, png(100, 100 + index));
      await store.element('dev.example.pack', 'plain');
      for (const id of ['leaf', 'star']) await store.element('dev.example.pack', id, { key: 'red', apply });
      store.trim();
      store.trim();
      expect(decoded.map(({ bitmap }) => bitmap.closed)).toEqual([true, true, false]);
      expect(made.map(({ closed }) => closed)).toEqual([false, false]);
    });

    it('is tried again after a failure', async () => {
      const { store, leaf } = await setUp();
      await expect(store.element('dev.example.pack', 'leaf', { key: 'red', apply: () => { throw new Error('no memory'); } })).rejects.toThrow('no memory');
      expect(await leaf('red')).toMatchObject({ width: 100 });
    });
  });

  it('has a message for every way adding can fail', () => {
    for (const error of assetErrors) expect(catalog).toHaveProperty([`asset-error.${error}`]);
  });
});
