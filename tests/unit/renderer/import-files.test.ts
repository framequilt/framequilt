import { describe, expect, it } from 'vitest';
import { assetLimits, type Added } from '../../../src/renderer/asset-store';
import { assetName, byName, readFiles, readImages } from '../../../src/renderer/import-files';

const asset = (sha256: string) => ({ sha256, ext: 'png', kind: 'image', width: 10, height: 20 }) as const;

// Adds a file whose first byte is its hash letter; 0 marks a file the store refuses as unreadable.
const fakeAdd = (read: number[]) => (bytes: Uint8Array<ArrayBuffer>): Promise<Added> => {
  const first = bytes[0] ?? 0;
  read.push(first);
  return Promise.resolve(first === 0 ? { ok: false, error: 'unreadable' } : { ok: true, asset: asset(String.fromCharCode(first).repeat(64)) });
};

const file = (name: string, letter: string): File => new File([new Uint8Array([letter.charCodeAt(0)])], name);
const broken = (name: string): File => new File([new Uint8Array([0])], name);

describe('assetName', () => {
  it.each([
    ['Home screen.png', 'Home screen.png'],
    ['  spaced.png  ', 'spaced.png'],
    ['shots/2024/home.png', 'home.png'],
    ['C:\\Users\\me\\Desktop\\home.png', 'home.png'],
    ['<img src=x onerror=alert(1)>.png', '<img src=x onerror=alert(1)>.png'],
  ])('keeps only the base name of %j', (name, expected) => {
    expect(assetName(name)).toBe(expected);
  });

  it('cuts a long name to 200 UTF-16 units without splitting a character', () => {
    expect(assetName(`${'a'.repeat(198)}😀😀.png`)).toBe(`${'a'.repeat(198)}😀`);
    expect(assetName(`${'a'.repeat(199)}👍🏽.png`)).toBe('a'.repeat(199));
  });

  it.each(['', '   ', 'folder/'])('gives no name for %j', (name) => {
    expect(assetName(name)).toBeUndefined();
  });
});

describe('byName', () => {
  it('orders numbers inside names by value, ignoring case', () => {
    const names = ['Screen 10.png', 'screen 2.png', 'Screen 1.png', 'screen 02b.png', 'about.png'];
    expect(names.map((name) => ({ name })).sort(byName).map(({ name }) => name)).toEqual(['about.png', 'Screen 1.png', 'screen 2.png', 'screen 02b.png', 'Screen 10.png']);
  });
});

describe('readImages', () => {
  it('adds each file in order with its name, lists refused files with the error, and reports progress after each file', async () => {
    const read: number[] = [];
    const progress: number[] = [];
    const result = await readImages([file('one.png', 'a'), broken('two.png'), file('three.png', 'b')], fakeAdd(read), (done) => {
      progress.push(done);
    });
    expect(result).toEqual({
      assets: [
        { ...asset('a'.repeat(64)), name: 'one.png' },
        { ...asset('b'.repeat(64)), name: 'three.png' },
      ],
      refused: [{ name: 'two.png', error: 'unreadable' }],
    });
    expect(progress).toEqual([1, 2, 3]);
  });

  it('refuses a file over the size limit without reading it', async () => {
    const read: number[] = [];
    const big = file('big.png', 'a');
    Object.defineProperty(big, 'size', { value: assetLimits.fileBytes + 1 });
    Object.defineProperty(big, 'arrayBuffer', {
      value: () => {
        throw new Error('read');
      },
    });
    const result = await readImages([big], fakeAdd(read), () => undefined);
    expect(result).toEqual({ assets: [], refused: [{ name: 'big.png', error: 'file-too-large' }] });
    expect(read).toEqual([]);
  });

  it('refuses a file that cannot be read as unreadable and goes on', async () => {
    const gone = file('gone.png', 'a');
    Object.defineProperty(gone, 'arrayBuffer', { value: () => Promise.reject(new Error('gone')) });
    const result = await readImages([gone, file('next.png', 'b')], fakeAdd([]), () => undefined);
    expect(result.refused).toEqual([{ name: 'gone.png', error: 'unreadable' }]);
    expect(result.assets.map(({ name }) => name)).toEqual(['next.png']);
  });

  it('keeps one asset with the first name when a batch holds the same bytes twice', async () => {
    const result = await readImages([file('first.png', 'a'), file('second.png', 'a')], fakeAdd([]), () => undefined);
    expect(result.assets).toEqual([{ ...asset('a'.repeat(64)), name: 'first.png' }]);
  });
});

describe('readFiles', () => {
  it('refuses a file over the given size limit without reading it', async () => {
    const read: number[] = [];
    const big = new File([new Uint8Array(11).fill(97)], 'big.woff2');
    const result = await readFiles([big, file('small.ttf', 'b')], fakeAdd(read), () => undefined, 10);
    expect(result.refused).toEqual([{ name: 'big.woff2', error: 'file-too-large' }]);
    expect(read).toEqual([98]);
  });
});
