import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, test, type JSHandle, type Page } from '@playwright/test';
import type { AssetStore } from '../../src/renderer/asset-store';
import { svgLimits } from '../../src/shared/ipc';
import { assetLimits } from '../../src/shared/image-bytes';
import { drawFiles, type FilesWindow } from './images';
import { assetStore, close, launch, type Bridge, type Launched } from './launch';
import { perfLimit } from './limits';
import { big, type FileWindow, files, keepFile, ns, opensWindow, outside, type Repeated, svg, useChain } from './svg-files';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

// The wait for the empty page and the drawing each have their time limit; two seconds more cover the start and the close of the window.
const longestDrawMs = svgLimits.emptyPageMs + svgLimits.drawMs + 2000;

test('draws every SVG outside the page or refuses it in time, and recognises any file, running no script, loading nothing and making no element', async () => {
  test.setTimeout(240_000);
  launched = await launch(['--host-resolver-rules=MAP * ~NOTFOUND'], undefined, { preload: join(import.meta.dirname, 'offline-recorder.js') });
  const { app, page } = launched;
  const assets = await assetStore(page);
  // Counts every element, image, object address and parse the page makes while files are added.
  await page.evaluate(() => {
    const made: string[] = [];
    Object.assign(window, { made });
    const count = <T extends object>(target: T, key: keyof T & string) => {
      const original = target[key] as (...args: unknown[]) => unknown;
      Object.defineProperty(target, key, {
        configurable: true,
        writable: true,
        value(this: unknown, ...args: unknown[]) {
          made.push(`${key} ${String(args[1] ?? args[0])}`);
          return original.apply(this, args);
        },
      });
    };
    count(Document.prototype, 'createElement');
    count(Document.prototype, 'createElementNS');
    count(URL, 'createObjectURL');
    count(DOMParser.prototype, 'parseFromString');
    const OriginalImage = window.Image;
    window.Image = function counted(width?: number, height?: number) {
      made.push('Image');
      return new OriginalImage(width, height);
    } as unknown as typeof Image;
  });
  const results: { outcome: string; addMs: number }[] = [];
  for (const [name, file] of files) {
    await keepFile(page, file);
    const result = await assets.evaluate(async (store) => {
      const started = performance.now();
      const added = await store.add((window as unknown as FileWindow).file);
      return { outcome: added.ok ? 'ok' : added.error, addMs: performance.now() - started };
    });
    console.log(`file ${name}: ${result.outcome} in ${result.addMs.toFixed(0)} ms`);
    results.push(result);
  }
  const outcomes = results.map(({ outcome }, index) => {
    const expected = files[index]?.[2];
    return Array.isArray(expected) && expected.includes(outcome) ? expected : outcome;
  });
  expect(outcomes).toEqual(files.map(([, , expected]) => expected));
  for (const [index, [name, , expected]] of files.entries()) {
    // Only a file that goes to be drawn waits for a page.
    expect(results[index]?.addMs, name).toBeLessThan(opensWindow(expected) ? longestDrawMs : svgLimits.drawMs + 2000);
  }
  expect(await page.evaluate(() => (window as unknown as { made: string[] }).made)).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { svgRan?: string }).svgRan ?? null)).toBeNull();
  const record = await app.evaluate(() => structuredClone((globalThis as unknown as { offlineRecord: { requests: string[]; connections: string[] } }).offlineRecord));
  expect(record).toEqual({ requests: [], connections: [] });
});

// Tiny files that a canvas cannot write: CMYK JPEG (16 x 8, red as C0 M255 Y255 K0), 16-bit grey PNG (12 x 6), and two-frame animated
// WebP and PNG (10 x 6, a red frame then a blue one).
const cmykJpeg = '/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwACAQEBAQECAQEBAgICAgIEAwICAgIFBAQDBAYFBgYGBQYGBgcJCAYHCQcGBggLCAkKCgoKCgYICwwLCgwJCgoK/8AAFAgACAAQBEMRAE0RAFkRAEsRAP/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/aAA4EQwBNAFkASwAAPwD9/K/n/r+f+v38oooor//Z';
const grey16Png = 'iVBORw0KGgoAAAANSUhEUgAAAAwAAAAGEAAAAACCFfweAAAAEklEQVR4nGNsYMAOmHCI00UCAE6aAIywJIWTAAAAAElFTkSuQmCC';
const animatedWebp = 'UklGRogAAABXRUJQVlA4WAoAAAACAAAACQAABQAAQU5JTQYAAAAAAAAAAABBTk1GKgAAAAAAAAAAAAkAAAUAAGQAAAJWUDhMEQAAAC8JQAEAB1CPmtej/4GI6H8AAEFOTUYqAAAAAAAAAAAACQAABQAAZAAAAFZQOEwRAAAALwlAAQAHUI961Lz/gYjofwAA';
// A 2 x 2 opaque red PNG.
const redPng = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==';
const animatedPng = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAGCAIAAAB1kpiRAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAAKAAAABgAAAAAAAAAAAGQD6AAAgoj3+wAAABRJREFUeJxjfCYnx4AbMOGRG2BpANZOAS5dGMOnAAAAGmZjVEwAAAABAAAACgAAAAYAAAAAAAAAAABkA+gAABn7HS8AAAAYZmRBVAAAAAJ4nGOUk3vGgBsw4ZEbYGkA1L4BLjHJgjMAAAAASUVORK5CYII=';

// EXIF in an APP1 segment, big-endian, one IFD entry: orientation (0x0112) = 6, a quarter turn clockwise.
const exifOrientation6 = [0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];

test('adds unusual raster files at the size of the decoded picture, and an animated file as its first frame', async () => {
  launched = await launch();
  const { page } = launched;
  const assets = await assetStore(page);
  const jpeg = await page.evaluate(async () => {
    const context = new OffscreenCanvas(40, 20).getContext('2d');
    if (!context) throw new Error('no 2D context');
    context.fillStyle = '#E8590C';
    context.fillRect(0, 0, 40, 20);
    return [...new Uint8Array(await (await context.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer())];
  });
  const base64 = (text: string): number[] => [...Buffer.from(text, 'base64')];
  // Name, file, and the asset size, the bitmap size and the colour of the top left pixel that adding it must give.
  const files: [string, number[] | Repeated, string][] = [
    ['a JPEG whose EXIF orientation swaps width and height', [...jpeg.slice(0, 2), ...exifOrientation6, ...jpeg.slice(2)], 'asset 20x40 bitmap 20x40 reddish'],
    ['a CMYK JPEG', base64(cmykJpeg), 'asset 16x8 bitmap 16x8 reddish'],
    ['a 16-bit PNG', base64(grey16Png), 'asset 12x6 bitmap 12x6 grey'],
    ['an animated WebP', base64(animatedWebp), 'asset 10x6 bitmap 10x6 reddish'],
    ['an animated PNG', base64(animatedPng), 'asset 10x6 bitmap 10x6 reddish'],
  ];
  for (const [name, bytes, expected] of files) {
    const result = await assets.evaluate(async (store, file) => {
      const added = await store.add(new Uint8Array(file));
      if (!added.ok) return added.error;
      const bitmap = await store.image(added.asset.sha256);
      if (!bitmap) return 'no bitmap';
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true });
      context?.drawImage(bitmap, 0, 0);
      const [r = 0, g = 0, b = 0] = context?.getImageData(0, 0, 1, 1).data ?? [];
      const colour = r > 150 && g < 140 && b < 100 ? 'reddish' : Math.abs(r - g) < 8 && Math.abs(g - b) < 8 && r > 100 && r < 160 ? 'grey' : `rgb(${String(r)}, ${String(g)}, ${String(b)})`;
      return `asset ${String(added.asset.width)}x${String(added.asset.height)} bitmap ${String(bitmap.width)}x${String(bitmap.height)} ${colour}`;
    }, bytes);
    expect(result, name).toBe(expected);
  }
});

test('gives an added picture a thumbnail that shows it when the graphics process dies during the import', async () => {
  test.skip(process.platform === 'win32', 'Windows cannot pause a process, so the import would end before the kill');
  launched = await launch();
  const { app, page } = launched;
  const assets = await assetStore(page);
  await drawFiles(page, [{ width: 1320, height: 2868, colour: '#E8590C', detail: 0 }]);
  const { pid, onGpu } = await app.evaluate(({ app: electronApp }) => {
    const status = electronApp.getGPUFeatureStatus();
    return {
      pid: electronApp.getAppMetrics().find((metric) => metric.type === 'GPU')?.pid ?? 0,
      onGpu: status['2d_canvas'].startsWith('enabled') && status.gpu_compositing.startsWith('enabled'),
    };
  });
  test.skip(pid === 0 || !onGpu, 'The app draws no canvas in a graphics process here, so a crash of it takes no pixels');
  // Paused first, so the work an import gives it is still open when it dies.
  process.kill(pid, 'SIGSTOP');
  const adding = assets.evaluate(async (store) => {
    const [file] = (window as unknown as FilesWindow).testFiles;
    if (!file) return 'no file';
    const added = await store.add(new Uint8Array(await file.arrayBuffer()));
    if (!added.ok) return added.error;
    const thumbnail = await store.thumbnail(added.asset.sha256);
    const context = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    if (!thumbnail || !context) return 'no thumbnail';
    context.drawImage(thumbnail, 0, 0);
    const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data;
    return Math.abs(r - 232) <= 3 && Math.abs(g - 89) <= 3 && Math.abs(b - 12) <= 3 && a === 255 ? 'orange' : `rgba(${[r, g, b, a].join(', ')})`;
  });
  try {
    await Promise.race([adding, new Promise((resolve) => setTimeout(resolve, 1000))]);
  } finally {
    process.kill(pid, 'SIGKILL');
  }
  expect(await adding).toBe('orange');
});

const heicFile = async (name: string): Promise<number[]> => [...(await readFile(join(import.meta.dirname, '../fixtures/heic', `${name}.heic`)))];

// Two versions of the system's decoder round a colour differently, so each channel may be 2 of 255 off; the size and the alpha may not.
const samePicture = (result: string, expected: string): boolean => {
  const [found, wanted] = [result.split(/[ ,]/), expected.split(/[ ,]/)];
  // The format and the size come first, then four numbers for each colour.
  return found.length === wanted.length && found.every((part, index) => part === wanted[index] || (index >= 2 && index % 4 !== 1 && Math.abs(Number(part) - Number(wanted[index])) <= 2));
};

test('adds HEIC pictures upright, with their transparency and in sRGB on macOS, and says elsewhere that there is no decoder', async () => {
  launched = await launch();
  const assets = await assetStore(launched.page);
  const [red, green, blue, white] = ['253,1,0,255', '2,254,2,255', '0,1,253,255', '255,255,255,255'];
  // File, size, and the colours in the middle of its quarters: top left, top right, bottom left, bottom right.
  const pictures: [string, string][] = [
    // The same stored pixels, each with another turn or flip to apply.
    ['orientation-1', `png 120x80 ${[red, green, blue, white].join(' ')}`],
    ['orientation-2', `png 120x80 ${[green, red, white, blue].join(' ')}`],
    ['orientation-3', `png 120x80 ${[white, blue, green, red].join(' ')}`],
    ['orientation-4', `png 120x80 ${[blue, white, red, green].join(' ')}`],
    ['orientation-5', `png 80x120 ${[red, blue, green, white].join(' ')}`],
    ['orientation-6', `png 80x120 ${[blue, red, white, green].join(' ')}`],
    ['orientation-7', `png 80x120 ${[white, green, blue, red].join(' ')}`],
    ['orientation-8', `png 80x120 ${[green, white, red, blue].join(' ')}`],
    ['transparent', `png 120x80 ${[red, green, '0,2,253,128', '0,0,0,0'].join(' ')}`],
    // Full red and green of Display P3 lie outside sRGB and end at its edge; the third colour, P3 (128, 77, 51), lies inside.
    ['display-p3', 'png 120x80 255,0,0,255 0,255,0,255 136,74,44,255 255,255,255,255'],
    ['ten-bit', 'png 120x80 255,0,0,255 0,255,0,255 136,73,45,255 255,255,255,255'],
    ['sequence', `png 120x80 ${Array(4).fill(red).join(' ')}`],
  ];
  for (const [name, picture] of pictures) {
    const expected = process.platform === 'darwin' ? picture : 'heic-no-decoder';
    const result = await assets.evaluate(async (store, file) => {
      const added = await store.add(new Uint8Array(file));
      if (!added.ok) return added.error;
      const bitmap = await store.image(added.asset.sha256);
      if (!bitmap) return 'no bitmap';
      const { width, height } = bitmap;
      const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
      context?.drawImage(bitmap, 0, 0);
      const colours = [[1, 1], [3, 1], [1, 3], [3, 3]].map(([x = 0, y = 0]) => context?.getImageData((x * width) / 4, (y * height) / 4, 1, 1).data.join(','));
      return [`${added.asset.ext} ${String(added.asset.width)}x${String(added.asset.height)}`, ...colours].join(' ');
    }, await heicFile(name));
    expect.soft(samePicture(result, expected) ? expected : result, name).toBe(expected);
  }
});

test('the main process refuses a HEIC payload that is not bytes, is over a limit or is another kind of file', async () => {
  launched = await launch();
  const answers = await launched.page.evaluate(
    async ({ file, cap }) => {
      const over = new Uint8Array(cap + 1);
      over.set(file);
      const huge = new Uint8Array(file);
      // The stated size sits eight bytes after the name of its box.
      const at = String.fromCharCode(...file).indexOf('ispe') + 8;
      huge.set([0, 1, 0, 0, 0, 1, 0, 0], at);
      const payloads: unknown[] = ['heic', file, new Uint16Array(4), undefined, over, huge, new Uint8Array(), new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>')];
      const found: string[] = [];
      for (const payload of payloads) {
        const result = await (window as unknown as Bridge).framequilt.decodeHeic(payload as Uint8Array<ArrayBuffer>);
        found.push(!result.ok ? result.error.code : 'refused' in result.value ? result.value.refused : 'decoded');
      }
      return found;
    },
    { file: await heicFile('quarters'), cap: assetLimits.fileBytes },
  );
  expect(answers).toEqual([...Array<string>(4).fill('invalid-payload'), 'file-too-large', 'too-many-pixels', 'unreadable', 'unreadable']);
});

test('quits while a HEIC picture is decoded and leaves no file and no decoder behind on macOS', async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'framequilt-e2e-heic-')));
  try {
    launched = await launch([], undefined, { env: { TMPDIR: temp } });
    const { app, page, userData } = launched;
    const ask = (bytes: number[]) =>
      page.evaluate(async (file) => {
        const result = await (window as unknown as Bridge).framequilt.decodeHeic(new Uint8Array(file));
        return result.ok && 'refused' in result.value ? result.value.refused : 'other';
      }, bytes);
    if (process.platform !== 'darwin') {
      expect(await ask(await heicFile('quarters'))).toBe('no-decoder');
      return;
    }
    const run = promisify(execFile);
    const folders = async (): Promise<number> => (await readdir(temp)).filter((name) => name.startsWith('framequilt-heic-')).length;
    const decoders = async (): Promise<number> => (await run('/bin/ps', ['-A', '-ww', '-o', 'args='])).stdout.split('\n').filter((line) => line.startsWith('/usr/bin/sips') && line.includes(temp)).length;
    const input = await page.evaluateHandle(() => document.createElement('input'));
    await input.evaluate((node) => {
      node.type = 'file';
    });
    await input.setInputFiles(join(import.meta.dirname, '../fixtures/heic/large.heic'));
    await input.evaluate(async (node) => {
      const bytes = new Uint8Array((await node.files?.[0]?.arrayBuffer()) ?? new ArrayBuffer());
      void (window as unknown as Bridge).framequilt.decodeHeic(bytes);
    });
    await expect.poll(async () => [await folders(), await decoders()], { intervals: [20] }).toEqual([1, 1]);
    await app.close();
    launched = undefined;
    await rm(userData, { recursive: true, force: true });
    expect(await folders()).toBe(0);
    await expect.poll(decoders, { timeout: 3000 }).toBe(0);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('removes at start the folder that a conversion left when the app was ended by force, and nothing that only looks like it', async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'framequilt-e2e-heic-')));
  try {
    const [stale, other] = [join(temp, 'framequilt-heic-aB3dE6'), join(temp, 'framequilt-heic-notes')];
    const old = new Date(Date.now() - 120_000);
    for (const folder of [stale, other]) {
      await mkdir(folder);
      await writeFile(join(folder, 'source'), 'a photo');
      await utimes(folder, old, old);
    }
    launched = await launch([], undefined, { env: { TMPDIR: temp, TEMP: temp, TMP: temp } });
    await expect.poll(async () => (await readdir(temp)).filter((name) => name.startsWith('framequilt-heic-'))).toEqual(['framequilt-heic-notes']);
    expect(await readdir(other)).toEqual(['source']);
  } finally {
    if (launched) await close(launched);
    launched = undefined;
    await rm(temp, { recursive: true, force: true });
  }
});

test('removes a while after the start the folder that the conversion of an app ended by force still wrote to', async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'framequilt-e2e-heic-')));
  try {
    const stale = join(temp, 'framequilt-heic-aB3dE6');
    await mkdir(stale);
    launched = await launch([], undefined, { preload: join(import.meta.dirname, 'long-timers.js'), env: { TMPDIR: temp, TEMP: temp, TMP: temp } });
    expect(await readdir(temp)).toContain('framequilt-heic-aB3dE6');
    const old = new Date(Date.now() - 120_000);
    await utimes(stale, old, old);
    await launched.app.evaluate(() => {
      for (const { run } of (globalThis as unknown as { longTimers: { run: () => void }[] }).longTimers) run();
    });
    expect(await readdir(temp)).not.toContain('framequilt-heic-aB3dE6');
  } finally {
    if (launched) await close(launched);
    launched = undefined;
    await rm(temp, { recursive: true, force: true });
  }
});

const orange = '#E8590C';

// The throwaway windows are every window but the editor, whose page is a file. Their processes are noted while they run.
type DrawWindows = { pids: Set<number>; timer: NodeJS.Timeout };
const watchDrawWindows = (app: Launched['app']): Promise<void> =>
  app.evaluate(({ BrowserWindow }) => {
    const pids = new Set<number>();
    const timer = setInterval(() => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.isDestroyed() || window.webContents.getURL().startsWith('file:')) continue;
        const pid = window.webContents.getOSProcessId();
        if (pid > 0) pids.add(pid);
      }
    }, 20);
    Object.assign(globalThis, { drawWindows: { pids, timer } satisfies DrawWindows });
  });
const drawWindowsLeft = (app: Launched['app']): Promise<{ windows: number; processes: number; seen: number }> =>
  app.evaluate(({ app: electronApp, BrowserWindow }) => {
    const { pids } = (globalThis as unknown as { drawWindows: DrawWindows }).drawWindows;
    const running = new Set(electronApp.getAppMetrics().map((metric) => metric.pid));
    return {
      windows: BrowserWindow.getAllWindows().filter((window) => !window.webContents.getURL().startsWith('file:')).length,
      processes: [...pids].filter((pid) => running.has(pid)).length,
      seen: pids.size,
    };
  });

/** Adds the SVG text through the asset store and returns the asset as 'png <width>x<height>' and the probed pixels as 'orange', 'clear' or rgba. */
const addSvg = (assets: JSHandle<AssetStore<ImageBitmap>>, text: string, points: [number, number][]): Promise<string> =>
  assets.evaluate(
    async (store, { bytes, at }) => {
      const added = await store.add(new TextEncoder().encode(bytes));
      if (!added.ok) return added.error;
      const bitmap = await store.image(added.asset.sha256);
      if (!bitmap) return 'no bitmap';
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true });
      if (!context) return 'no 2D context';
      context.drawImage(bitmap, 0, 0);
      const probed = at.map(([x, y]) => {
        const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(x, y, 1, 1).data;
        if (a === 0) return 'clear';
        return Math.abs(r - 232) <= 3 && Math.abs(g - 89) <= 3 && Math.abs(b - 12) <= 3 && a === 255 ? 'orange' : `rgba(${[r, g, b, a].join(', ')})`;
      });
      return [`${added.asset.ext} ${String(added.asset.width)}x${String(added.asset.height)}`, ...probed].join(' ');
    },
    { bytes: text, at: points },
  );

test('draws an SVG into a PNG asset that keeps its aspect and transparency, its longest side between 1320 and 2868 pixels', async () => {
  launched = await launch();
  const assets = await assetStore(launched.page);
  // Name, file, the pixels to probe and what adding it must give; each drawing fills its left half and leaves the rest empty.
  const cases: [string, string, [number, number][], string][] = [
    ['width and height', svg(`<rect width="20" height="20" fill="${orange}"/>`, 'width="40" height="20"'), [[655, 330], [665, 330]], 'png 1320x660 orange clear'],
    ['a viewBox only', svg(`<rect width="15" height="60" fill="${orange}"/>`, 'viewBox="0 0 30 60"'), [[325, 660], [335, 660]], 'png 660x1320 orange clear'],
    ['neither', svg(`<rect width="150" height="150" fill="${orange}"/>`, ''), [[655, 330], [665, 330]], 'png 1320x660 orange clear'],
    // At the design size the edge falls between two pixels, with no blur on either side.
    ['the size of a phone screen', svg(`<rect width="660" height="2868" fill="${orange}"/>`, 'width="1320" height="2868"'), [[659, 1400], [660, 1400]], 'png 1320x2868 orange clear'],
    ['a size past the largest raster', svg(`<rect width="5000" height="10000" fill="${orange}"/>`, 'width="10000" height="10000"'), [[1428, 9], [1440, 9]], 'png 2868x2868 orange clear'],
    // A square viewBox in a wide box is drawn whole and centred, as a browser shows it.
    ['a viewBox of another aspect', svg(`<rect width="10" height="10" fill="${orange}"/>`, 'width="40" height="20" viewBox="0 0 10 10"'), [[320, 330], [340, 330], [980, 330], [1000, 330]], 'png 1320x660 clear orange orange clear'],
  ];
  for (const [name, text, points, expected] of cases) expect(await addSvg(assets, text, points), name).toBe(expected);
});

test('draws a picture of any size whole and sharp in a window that fits any screen', async () => {
  launched = await launch();
  const { app, page } = launched;
  const assets = await assetStore(page);
  await app.evaluate(({ app: electronApp }) => {
    const sides: number[] = [];
    electronApp.on('browser-window-created', (_event, window) => {
      window.webContents.on('paint', () => sides.push(...window.getSize()));
    });
    Object.assign(globalThis, { drawWindowSides: sides });
  });
  // One size for each number of pixels per CSS pixel the drawing window can have, up to the largest picture.
  for (const size of [1320, 1900, 2200, 2500, 2868]) {
    // A frame one pixel wide along all four edges: a picture cut, blurred or moved by a single pixel loses part of it.
    const frame = svg(`<path d="M0 0H${String(size)}V${String(size)}H0ZM1 1V${String(size - 1)}H${String(size - 1)}V1Z" fill="${orange}"/>`, `width="${String(size)}" height="${String(size)}"`);
    const square = (from: number): [number, number][] => {
      const to = size - 1 - from;
      const middle = size / 2;
      return [[from, from], [to, from], [from, to], [to, to], [middle, from], [to, middle], [middle, to], [from, middle]];
    };
    expect(await addSvg(assets, frame, [...square(0), ...square(1)])).toBe(`png ${String(size)}x${String(size)}${' orange'.repeat(8)}${' clear'.repeat(8)}`);
  }
  const sides = await app.evaluate(() => (globalThis as unknown as { drawWindowSides: number[] }).drawWindowSides);
  expect(sides.length).toBeGreaterThan(0);
  // Under half of the editor window's own smallest size, so any screen that shows the editor holds it, also at twice the display scale.
  expect(Math.max(...sides)).toBeLessThanOrEqual(320);
});

test('stores nothing but the drawing at sizes that nearly fill the frame', async () => {
  launched = await launch();
  const assets = await assetStore(launched.page);
  // How many pixels of the stored picture are the drawing's orange, and how many are neither that nor clear.
  const stored = (text: string): Promise<string> =>
    assets.evaluate(async (store, bytes) => {
      const added = await store.add(new TextEncoder().encode(bytes));
      if (!added.ok) return added.error;
      const bitmap = await store.image(added.asset.sha256);
      const context = bitmap && new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true });
      if (!context) return 'no picture';
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      let orangePixels = 0;
      let others = 0;
      for (let i = 0; i < data.length; i += 4) {
        const [r = 0, g = 0, b = 0, a = 0] = data.subarray(i, i + 4);
        if (a === 255 && Math.abs(r - 232) <= 3 && Math.abs(g - 89) <= 3 && Math.abs(b - 12) <= 3) orangePixels += 1;
        else if (a > 0) others += 1;
      }
      return `${String(bitmap.width)}x${String(bitmap.height)}: ${String(orangePixels)} orange, ${String(others)} other`;
    }, text);
  const results: string[] = [];
  const expected: string[] = [];
  for (const [width, height] of [
    // The size with the least room past it for each number of pixels per CSS pixel: exactly one CSS pixel each way.
    [1595, 1595],
    [1914, 1914],
    [2233, 2233],
    [2552, 2552],
    [2691, 2691],
    // One pixel off a whole number of window steps.
    [1599, 1599],
    [1919, 1079],
    [2559, 1439],
    [2699, 1439],
  ] as const) {
    const size = `width="${String(width)}" height="${String(height)}"`;
    const name = `${String(width)}x${String(height)}`;
    results.push(await stored(svg(`<rect width="10" height="10" fill="${orange}"/>`, size)), await stored(svg(`<rect width="${String(width)}" height="${String(height)}" fill="${orange}"/>`, size)));
    expected.push(`${name}: 100 orange, 0 other`, `${name}: ${String(width * height)} orange, 0 other`);
  }
  expect(results).toEqual(expected);
});

test('draws a tall strip whose rounded width stretches it past the end of the picture', async () => {
  launched = await launch();
  const assets = await assetStore(launched.page);
  expect(await addSvg(assets, svg(`<rect width="2" height="6000" fill="${orange}"/>`, 'width="2" height="6000"'), [[0, 0], [0, 2867]])).toBe('png 1x2868 orange orange');
});

test('refuses an empty drawing at sizes that nearly fill the frame', async () => {
  launched = await launch();
  const assets = await assetStore(launched.page);
  for (const size of ['width="1595" height="1595"', 'width="1599" height="1599"', 'width="1919" height="1079"']) expect.soft(await addSvg(assets, svg('<g/>', size), []), size).toBe('unreadable');
});

// The size check of a painted frame counts on this unit; with sizes in CSS pixels it would refuse every drawing.
test('gives the size of a painted frame in pixels, not in CSS pixels', async () => {
  launched = await launch();
  const { app, page } = launched;
  const assets = await assetStore(page);
  await app.evaluate(({ app: electronApp }) => {
    electronApp.once('browser-window-created', (_event, window) => {
      window.webContents.once('paint', (_paint, _dirty, image) => {
        Object.assign(globalThis, { frameSize: { window: window.getContentSize(), frame: image.getSize() } });
      });
    });
  });
  await addSvg(assets, svg(`<rect width="40" height="40" fill="${orange}"/>`), []);
  const sizes = await app.evaluate(() => (globalThis as unknown as { frameSize: unknown }).frameSize);
  expect(sizes, 'NativeImage.getSize() changed its unit: the size check and the crop of a painted frame must change with it').toEqual({ window: [280, 280], frame: { width: 1400, height: 1400 } });
});

test('refuses a drawing whose window the system made smaller, rather than storing a cut picture', async () => {
  launched = await launch();
  const { app, page } = launched;
  const assets = await assetStore(page);
  await app.evaluate(({ app: electronApp }) => {
    electronApp.once('browser-window-created', (_event, window) => {
      window.webContents.once('did-start-loading', () => {
        const [width = 0, height = 0] = window.getContentSize();
        window.setContentSize(width - 20, height);
      });
    });
  });
  const plain = svg(`<rect width="40" height="40" fill="${orange}"/>`);
  expect(await addSvg(assets, plain, [])).toBe('unreadable');
  expect(await addSvg(assets, plain, [[1319, 1319]])).toBe('png 1320x1320 orange');
});

test('waits for the drawing when its page is painted once more while still empty, and refuses a drawing with nothing to see at once', async () => {
  launched = await launch();
  const { app, page } = launched;
  const assets = await assetStore(page);
  await app.evaluate(({ app: electronApp }) => {
    electronApp.on('browser-window-created', (_event, window) => {
      window.webContents.once('did-finish-load', () => {
        // The repaint comes at once, so it is asked for after the app has seen the load. When the drawing was painted before the load, the
        // window is gone by then; an error thrown here would open a modal error box, which stops the main process without a word in the log.
        setImmediate(() => {
          if (!window.isDestroyed()) window.webContents.invalidate();
        });
      });
    });
  });
  expect(await addSvg(assets, svg(`<rect width="40" height="40" fill="${orange}"/>`), [[5, 5]])).toBe('png 1320x1320 orange');
  const started = performance.now();
  expect(await addSvg(assets, svg('<g/>'), [])).toBe('unreadable');
  expect(performance.now() - started).toBeLessThan(svgLimits.drawMs);
});

// Gives the next drawing window a frame of its own size in one colour before any it paints itself; `pixel` is blue, green, red, alpha.
const plantFrame = (app: Launched['app'], pixel: number[]): Promise<void> =>
  app.evaluate(({ app: electronApp, nativeImage }, colour) => {
    electronApp.once('browser-window-created', (_event, window) => {
      window.webContents.once('did-start-loading', () => {
        // The frame of a 1320 x 1320 picture.
        const side = 1400;
        const blank = nativeImage.createFromBitmap(Buffer.alloc(side * side * 4, Buffer.from(colour)), { width: side, height: side });
        window.webContents.emit('paint', {}, { x: 0, y: 0, width: side, height: side }, blank);
      });
    });
  }, pixel);

test('takes no blank frame of one opaque colour for the drawing', async () => {
  launched = await launch();
  const { app, page } = launched;
  const assets = await assetStore(page);
  const results: string[] = [];
  for (const colour of [[255, 255, 255, 255], [0, 0, 0, 255]]) {
    // The store answers a file it has seen without drawing it again, so each colour gets files of its own.
    const own = `<!-- ${String(colour)} -->`;
    await plantFrame(app, colour);
    results.push(await addSvg(assets, svg(`${own}<rect width="20" height="40" fill="${orange}"/>`), [[5, 5], [1319, 1319]]));
    await plantFrame(app, colour);
    results.push(await addSvg(assets, svg(`${own}<g/>`), []));
  }
  expect(results).toEqual(['png 1320x1320 orange clear', 'unreadable', 'png 1320x1320 orange clear', 'unreadable']);
});

type MediaFeature = { name: string; value: string };
// Turns system display settings on in the next drawing window, which paints nothing before they are in force.
const emulateNextDrawing = (app: Launched['app'], features: MediaFeature[]): Promise<void> =>
  app.evaluate(({ app: electronApp }, wanted) => {
    electronApp.once('browser-window-created', (_event, { webContents }) => {
      webContents.stopPainting();
      // Before a navigation the command may never answer.
      webContents.once('did-start-navigation', () => {
        webContents.debugger.attach('1.3');
        void webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: wanted }).then(() => {
          webContents.startPainting();
        });
      });
    });
  }, features);

test('draws in the colours of the file when the system forces its own colours on pages', async () => {
  launched = await launch();
  const { app, page } = launched;
  const assets = await assetStore(page);
  const results: Record<string, string[]> = {};
  for (const theme of ['light', 'dark']) {
    const forced = [
      { name: 'forced-colors', value: 'active' },
      { name: 'prefers-color-scheme', value: theme },
    ];
    // The store answers a file it has seen without drawing it again, so each theme gets files of its own.
    const own = `<!-- ${theme} -->`;
    await emulateNextDrawing(app, forced);
    const drawn = await addSvg(assets, svg(`${own}<rect width="20" height="40" fill="${orange}"/>`), [[5, 5], [1319, 1319]]);
    await emulateNextDrawing(app, forced);
    results[theme] = [drawn, await addSvg(assets, svg(`${own}<g/>`), [])];
  }
  const expected = ['png 1320x1320 orange clear', 'unreadable'];
  expect(results).toEqual({ light: expected, dark: expected });
});

test('draws a file with rules for a dark theme into the same picture in the light and the dark theme', async () => {
  launched = await launch();
  const { app, page } = launched;
  const themed = svg(`<style>@media (prefers-color-scheme: dark){rect{fill:#1971C2}}</style><rect width="20" height="40" fill="${orange}"/>`);
  const drawn: { dark: boolean; png: string }[] = [];
  for (const theme of ['light', 'dark'] as const) {
    await app.evaluate(({ app: electronApp, nativeTheme }, source) => {
      nativeTheme.themeSource = source;
      electronApp.once('browser-window-created', (_event, window) => {
        window.webContents.stopPainting();
      });
    }, theme);
    const opened = app.waitForEvent('window');
    const answer = page.evaluate(async (text) => {
      const result = await (window as unknown as Bridge).framequilt.rasteriseSvg(new TextEncoder().encode(text));
      if (!result.ok || 'refused' in result.value) return JSON.stringify(result);
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256', result.value.png))].join();
    }, themed);
    const drawPage = await opened;
    // The test runner sets a light scheme on every page; without it the drawing's page follows the app's theme, as for a user.
    await drawPage.emulateMedia({ colorScheme: null });
    const dark = await drawPage.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((window) => !window.webContents.getURL().startsWith('file:'))
        ?.webContents.startPainting();
    });
    drawn.push({ dark, png: await answer });
  }
  expect(drawn.map(({ dark }) => dark)).toEqual([false, true]);
  expect(drawn[0]?.png).toMatch(/^[\d,]+$/);
  expect(drawn[1]?.png).toBe(drawn[0]?.png);
  // The picture both themes give is the light one.
  expect(await addSvg(await assetStore(page), themed, [[5, 5], [1319, 1319]])).toBe('png 1320x1320 orange clear');
});

// Two hundred chained page-sized shadows: far more drawing than the time limit allows, from a file of ten kilobytes.
const neverEnds = svg(`<filter id="f">${'<feDropShadow dx="2" dy="2" stdDeviation="30"/>'.repeat(200)}</filter><rect width="2000" height="2000" filter="url(#f)"/>`, big);

// Page-sized blurs grow the graphics process the app shares, and many small shapes grow the drawing's own; each stays under its cap.
const blursAndShapes = svg(
  `<filter id="f"><feGaussianBlur stdDeviation="80"/></filter><g opacity="0.9">${'<rect width="4000" height="4000" filter="url(#f)"/>'.repeat(600)}</g>${'<rect width="3" height="3" x="1" y="1" fill="#E8590C"/>'.repeat(120_000)}`,
  'width="4096" height="4096"',
);

// Name, file, the refusals it may end with, and the shortest and longest time that may take: past the time limit, or before it when memory
// runs out first.
const endless: [string, string, string[], number, number][] = [
  ['does not finish within the time limit', neverEnds, ['svg-too-slow'], svgLimits.drawMs, longestDrawMs],
  ['outgrows the memory cap of its process', useChain(5, 10), ['svg-not-drawn'], 0, svgLimits.drawMs],
  // Without a graphics card the blurs are slower, and the time limit may end the drawing first.
  ['outgrows the memory cap it shares with the graphics process', blursAndShapes, ['svg-not-drawn', 'svg-too-slow'], 0, longestDrawMs],
];
for (const [name, text, refusals, shortest, longest] of endless) {
  test(`refuses a drawing that ${name} and ends its process`, async () => {
    launched = await launch();
    const { app, page } = launched;
    const assets = await assetStore(page);
    await watchDrawWindows(app);
    const { outcome, ms } = await assets.evaluate(async (store, file) => {
      const started = performance.now();
      const added = await store.add(new TextEncoder().encode(file));
      return { outcome: added.ok ? 'ok' : added.error, ms: performance.now() - started };
    }, text);
    expect(refusals).toContain(outcome);
    expect(ms).toBeGreaterThanOrEqual(shortest);
    expect(ms).toBeLessThan(longest);
    await expect.poll(() => drawWindowsLeft(app), { timeout: 3000 }).toEqual({ windows: 0, processes: 0, seen: 1 });
    // The next drawing gets a fresh window and succeeds.
    expect(await addSvg(assets, svg(`<rect width="40" height="40" fill="${orange}"/>`), [[5, 5]])).toBe('png 1320x1320 orange');
  });
}

// Puts the main process's timers of the two drawing limits on a clock the test moves by hand, and moves it by `opened` ms when a drawing window
// has opened and by `painted` ms at its first frame, the empty page.
type LimitClock = { opened: number; painted: number; advance: (ms: number) => void };
const holdLimitClock = (app: Launched['app'], opened: number, painted: number): Promise<void> =>
  app.evaluate(
    ({ app: electronApp }, { limits, steps }) => {
      const waiting = new Map<unknown, { due: number; fire: () => void }>();
      let now = 0;
      const clock: LimitClock = {
        ...steps,
        advance: (ms) => {
          now += ms;
          for (const [handle, { due, fire }] of waiting) {
            if (due > now) continue;
            waiting.delete(handle);
            fire();
          }
        },
      };
      const { setTimeout: start, clearTimeout: stop } = globalThis;
      Object.assign(globalThis, {
        limitClock: clock,
        setTimeout: (fire: () => void, ms?: number, ...rest: unknown[]) => {
          if (ms === undefined || !limits.includes(ms)) return start(fire, ms, ...rest);
          const handle = {};
          waiting.set(handle, { due: now + ms, fire });
          return handle;
        },
        clearTimeout: (handle: NodeJS.Timeout) => {
          if (!waiting.delete(handle)) stop(handle);
        },
      });
      electronApp.on('browser-window-created', (_event, window) => {
        let waited = false;
        const waitForFrame = (): void => {
          if (waited) return;
          waited = true;
          clock.advance(clock.opened);
        };
        // The window is reported before the drawing's limit is set.
        setImmediate(waitForFrame);
        window.webContents.once('paint', () => {
          // The first frame can overtake the immediate. This listener runs before the app's own, so the wait never counts as drawing time.
          waitForFrame();
          setImmediate(() => {
            clock.advance(clock.painted);
          });
        });
      });
    },
    { limits: [svgLimits.emptyPageMs, svgLimits.drawMs] as number[], steps: { opened, painted } },
  );

test('draws a plain drawing right after one that was ended at the time limit, although its page is late to paint', async () => {
  launched = await launch();
  const { app, page } = launched;
  const assets = await assetStore(page);
  // The graphics process may still be busy with the first drawing, so the page of the second paints late; that wait is not its own time.
  await holdLimitClock(app, svgLimits.emptyPageMs - 1, svgLimits.drawMs);
  expect(await addSvg(assets, neverEnds, [])).toBe('svg-too-slow');
  await app.evaluate((_electron, ms) => {
    (globalThis as unknown as { limitClock: LimitClock }).limitClock.painted = ms;
  }, svgLimits.drawMs - 1);
  expect(await addSvg(assets, svg(`<rect width="40" height="40" fill="${orange}"/>`), [[5, 5]])).toBe('png 1320x1320 orange');
  // A blank frame can also come at once, before the page's process has started.
  await plantFrame(app, [255, 255, 255, 255]);
  expect(await addSvg(assets, svg(`<rect width="20" height="40" fill="${orange}"/>`), [[5, 5], [1319, 1319]])).toBe('png 1320x1320 orange clear');
});

test('refuses a drawing whose page never paints once it has waited the limit for that, and ends its process', async () => {
  launched = await launch();
  const { app, page } = launched;
  const assets = await assetStore(page);
  await watchDrawWindows(app);
  await holdLimitClock(app, svgLimits.emptyPageMs - 1, 0);
  await app.evaluate(({ app: electronApp }) => {
    electronApp.once('browser-window-created', (_event, window) => {
      window.webContents.stopPainting();
    });
  });
  const answer = addSvg(assets, svg(`<rect width="40" height="40" fill="${orange}"/>`), []);
  // The page is loaded and its process runs, but no frame comes; the wait is one millisecond short of the limit.
  await expect.poll(() => drawWindowsLeft(app)).toEqual({ windows: 1, processes: 1, seen: 1 });
  await app.evaluate(() => {
    (globalThis as unknown as { limitClock: LimitClock }).limitClock.advance(1);
  });
  expect(await answer).toBe('svg-too-slow');
  await expect.poll(() => drawWindowsLeft(app), { timeout: 3000 }).toEqual({ windows: 0, processes: 0, seen: 1 });
});

test('asks to add a drawing again when it was not drawn in time, and calls only a file over a limit too large', async () => {
  launched = await launch();
  const { app, page } = launched;
  await page.getByRole('tab', { name: 'Uploads' }).click();
  // The whole wait for the first frame is over as soon as the window opens.
  await holdLimitClock(app, svgLimits.emptyPageMs, 0);
  await page.getByTestId('choose-images').setInputFiles([
    { name: 'late.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg(`<rect width="40" height="40" fill="${orange}"/>`)) },
    { name: 'large.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg(`<!--${'-'.repeat(svgLimits.bytes)}--><rect width="40" height="40"/>`)) },
  ]);
  await expect(page.getByRole('region', { name: '2 files were not added' }).getByRole('listitem')).toHaveText([
    'late.svgThis SVG could not be drawn in time. Add it again. If it still fails, export it as PNG and add that.',
    'large.svgThis SVG is too large to draw. Export it as PNG and add it again.',
  ]);
});

test('logs the frames that were not taken when a drawing is refused at the time limit', async () => {
  launched = await launch();
  const { app, page } = launched;
  const assets = await assetStore(page);
  await holdLimitClock(app, 0, svgLimits.drawMs);
  await app.evaluate(({ app: electronApp }) => {
    electronApp.once('browser-window-created', (_event, window) => {
      window.webContents.stopPainting();
    });
  });
  await plantFrame(app, [255, 255, 255, 255]);
  const logged = app.waitForEvent('console', (message) => message.text().includes('SVG drawing'));
  expect(await addSvg(assets, svg(`<rect width="40" height="40" fill="${orange}"/>`), [])).toBe('svg-too-slow');
  expect((await logged).text()).toContain('frames not taken: 1 flat 255,255,255,255');
});

for (const [name, overCap] of [
  ['its own process', 'drawing'],
  ['the graphics process', 'graphics'],
] as const) {
  test(`refuses a drawing for the memory of ${name} while its page has not painted yet`, async () => {
    launched = await launch();
    const { app, page } = launched;
    // An empty page takes little memory, so the reading of a page that never paints is raised by the whole cap.
    await app.evaluate(
      ({ app: electronApp }, { raised, kilobytes }) => {
        const read = electronApp.getAppMetrics.bind(electronApp);
        electronApp.once('browser-window-created', (_event, window) => {
          window.webContents.stopPainting();
          electronApp.getAppMetrics = () => {
            const pid = window.isDestroyed() ? undefined : window.webContents.getOSProcessId();
            return read().map((metric) =>
              (raised === 'drawing' ? metric.pid === pid : metric.type === 'GPU') ? { ...metric, memory: { ...metric.memory, workingSetSize: metric.memory.workingSetSize + kilobytes } } : metric,
            );
          };
        });
      },
      { raised: overCap, kilobytes: svgLimits.withGraphicsBytes / 1024 },
    );
    const answer = await page.evaluate(async (text) => {
      const result = await (window as unknown as Bridge).framequilt.rasteriseSvg(new TextEncoder().encode(text));
      return !result.ok ? result.error.code : 'refused' in result.value ? result.value.refused : 'drawn';
    }, svg(`<rect width="40" height="40" fill="${orange}"/>`));
    expect(answer).toBe('too-large');
  });
}

for (const event of ['activate', 'second-instance'] as const) {
  test(`opens the editor again on ${event} when it was closed while a drawing runs`, async () => {
    launched = await launch();
    const { app, page } = launched;
    const assets = await assetStore(page);
    await watchDrawWindows(app);
    void assets.evaluate((store, text) => store.add(new TextEncoder().encode(text)), neverEnds).catch(() => undefined);
    await expect.poll(async () => (await drawWindowsLeft(app)).windows).toBe(1);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().startsWith('file:'))
        ?.close();
    });
    await expect.poll(() => page.isClosed()).toBe(true);
    await app.evaluate(({ app: electronApp }, name) => {
      electronApp.emit(name);
    }, event);
    // Not the next window event: the drawing's own window can be announced late, after the editor was closed.
    const editor = (): Page | undefined => app.windows().find((window) => window.url().startsWith('file:'));
    await expect.poll(() => editor() !== undefined).toBe(true);
    await expect((editor() ?? page).getByRole('tablist')).toBeVisible();
  });
}

test('quits while a drawing runs and leaves no drawing process behind', async () => {
  launched = await launch();
  const { app, page, userData } = launched;
  const assets = await assetStore(page);
  await watchDrawWindows(app);
  void assets.evaluate((store, text) => store.add(new TextEncoder().encode(text)), neverEnds).catch(() => undefined);
  await expect.poll(async () => (await drawWindowsLeft(app)).processes).toBe(1);
  const pids = await app.evaluate(() => [...(globalThis as unknown as { drawWindows: DrawWindows }).drawWindows.pids]);
  await app.close();
  launched = undefined;
  await rm(userData, { recursive: true, force: true });
  // Signal 0 only asks whether the process still exists.
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  await expect.poll(() => pids.filter(alive), { timeout: 3000 }).toEqual([]);
});

// Reads the longest gap so far between ticks of a 2 ms timer in the main process.
const watchMainGap = async (app: Launched['app']): Promise<() => Promise<number>> => {
  await app.evaluate(() => {
    const gap = { ms: 0 };
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      gap.ms = Math.max(gap.ms, now - last);
      last = now;
    }, 2);
    Object.assign(globalThis, { mainGap: gap });
  });
  return () => app.evaluate(() => (globalThis as unknown as { mainGap: { ms: number } }).mainGap.ms);
};

test('keeps the main process answering while it turns a large drawing of noise into a PNG', async () => {
  launched = await launch();
  const { app, page } = launched;
  const mainGapMs = await watchMainGap(app);
  // Noise does not compress, so the PNG of a drawing of the largest size takes the longest to write.
  const noise = svg('<filter id="t"><feTurbulence baseFrequency="0.5" numOctaves="4"/></filter><rect width="8000" height="8000" filter="url(#t)"/>', 'width="8000" height="8000"');
  const answer = await page.evaluate(async (text) => {
    const result = await (window as unknown as Bridge).framequilt.rasteriseSvg(new TextEncoder().encode(text));
    return !result.ok ? result.error.code : 'refused' in result.value ? result.value.refused : `${String(result.value.width)}x${String(result.value.height)} over 25 MB: ${String(result.value.png.length > 25 * 1024 * 1024)}`;
  }, noise);
  expect(answer).toBe('2868x2868 over 25 MB: true');
  expect(await mainGapMs()).toBeLessThan(perfLimit(100, 'time'));
});

test('keeps the main process answering between broken files that waited behind a slow drawing', async () => {
  launched = await launch();
  const { app, page } = launched;
  const mainGapMs = await watchMainGap(app);
  const slow = svg(`<filter id="f">${'<feDropShadow dx="2" dy="2" stdDeviation="30"/>'.repeat(200)}</filter><rect width="2000" height="2000" filter="url(#f)"/>`, big);
  const answers = await page.evaluate(
    async ({ slow, head, bytes, waiting }) => {
      // End tags that never close are the slowest kind of file to refuse; all of them wait while the first drawing runs.
      const unit = `</svg${' '.repeat(60)}`;
      const broken = `${head}${unit.repeat(Math.floor((bytes - head.length) / unit.length))}`;
      const results = await Promise.all(
        [slow, ...Array<string>(waiting).fill(broken)].map((text) => (window as unknown as Bridge).framequilt.rasteriseSvg(new TextEncoder().encode(text))),
      );
      return results.map((result) => (!result.ok ? result.error.code : 'refused' in result.value ? result.value.refused : 'drawn'));
    },
    { slow, head: `<svg ${ns} ${big}>`, bytes: svgLimits.bytes, waiting: svgLimits.waiting },
  );
  expect(answers.slice(1)).toEqual(Array<string>(svgLimits.waiting).fill('not-drawable'));
  // One file takes up to about 100 ms; all of them in one go take over 500 ms.
  expect(await mainGapMs()).toBeLessThan(perfLimit(250, 'time'));
});

test('returns the main process to near its level from before a drawing at the largest size once the drawing is done', async () => {
  launched = await launch();
  const { app, page } = launched;
  const mainMb = (): Promise<number> =>
    app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().reduce((sum, metric) => sum + (metric.type === 'Browser' ? metric.memory.workingSetSize : 0), 0) / 1024);
  const before = await mainMb();
  const answer = await page.evaluate(async (text) => {
    const result = await (window as unknown as Bridge).framequilt.rasteriseSvg(new TextEncoder().encode(text));
    return !result.ok ? result.error.code : 'refused' in result.value ? result.value.refused : `${String(result.value.width)}x${String(result.value.height)}`;
  }, svg(`<rect width="4000" height="4000" fill="${orange}"/>`, 'width="4096" height="4096"'));
  expect(answer).toBe('2868x2868');
  await expect.poll(mainMb, { timeout: 10_000 }).toBeLessThan(before + perfLimit(60, 'memory'));
});

test('draws as many SVG drawings as may wait, in the order asked, and refuses one more at once as busy', async () => {
  test.setTimeout(90_000);
  launched = await launch();
  const asked = svgLimits.waiting + 2;
  const results = await launched.page.evaluate(
    (texts) => {
      const started = performance.now();
      return Promise.all(
        texts.map(async (text) => {
          const result = await (window as unknown as Bridge).framequilt.rasteriseSvg(new TextEncoder().encode(text));
          const answer = !result.ok ? result.error.code : 'refused' in result.value ? result.value.refused : `${String(result.value.width)}x${String(result.value.height)}`;
          return { answer, ms: performance.now() - started };
        }),
      );
    },
    Array.from({ length: asked }, (_, k) => svg(`<circle r="${String(k + 1)}" fill="${orange}"/>`, `width="${String(10 + k)}" height="10"`)),
  );
  const drawn = results.slice(0, -1);
  expect(results.map(({ answer }) => answer)).toEqual([...drawn.map((_, k) => `1320x${String(Math.round(13_200 / (10 + k)))}`), 'busy']);
  expect(drawn.map(({ ms }) => ms)).toEqual(drawn.map(({ ms }) => ms).toSorted((a, b) => a - b));
  expect(results.at(-1)?.ms).toBeLessThan(drawn[0]?.ms ?? 0);
});

test('the main process refuses an SVG payload that is not bytes, is over the size cap, is not a whole SVG or has no size to draw at', async () => {
  launched = await launch();
  const { page } = launched;
  const { answers, ms } = await page.evaluate(async (cap) => {
    const { framequilt } = window as unknown as Bridge;
    const ask = async (payload: unknown): Promise<string> => {
      const result = await framequilt.rasteriseSvg(payload as Uint8Array<ArrayBuffer>);
      return !result.ok ? result.error.code : 'refused' in result.value ? result.value.refused : 'drawn';
    };
    const over = new Uint8Array(cap + 1).fill(0x20);
    over.set(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4">'));
    const bytes = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
    const notSvg = [
      new Uint8Array(),
      Uint8Array.from({ length: 64 }, (_, k) => (k * 89 + 7) % 256),
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      bytes('<!doctype html><html><body><svg width="4" height="4"></svg></body></html>'),
      bytes('<svg width="4" height="4"><rect width="4" height="4"/></svg>'),
      bytes('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/>'),
    ];
    const noSize = ['width="0" height="4"', 'width="-4" height="4"', 'width="wide" height="4"', 'width="100000" height="1"'].map((size) => bytes(`<svg xmlns="http://www.w3.org/2000/svg" ${size}><rect width="4" height="4"/></svg>`));
    const payloads: unknown[] = ['<svg/>', [60, 115, 118, 103], new Uint16Array(4), undefined, over, ...notSvg, ...noSize];
    const answers: string[] = [];
    const started = performance.now();
    for (const payload of payloads) answers.push(await ask(payload));
    return { answers, ms: performance.now() - started };
  }, svgLimits.bytes);
  expect(answers).toEqual(['invalid-payload', 'invalid-payload', 'invalid-payload', 'invalid-payload', 'too-large', ...Array<string>(10).fill('not-drawable')]);
  // Each is refused from its bytes, before a window is opened to draw it.
  expect(ms).toBeLessThan(svgLimits.drawMs);
});

test('draws in a hidden window with its own session, no bridge to the app and no way to its files or the network', async () => {
  launched = await launch(['--host-resolver-rules=MAP * ~NOTFOUND'], undefined, { preload: join(import.meta.dirname, 'offline-recorder.js') });
  const { app, page } = launched;
  const assets = await assetStore(page);
  // The picture is served at the first frame. Without one the page stays idle and its window open, however long the look inside takes; a page
  // with a heavy drawing can answer nothing until its window is closed.
  await holdLimitClock(app, 0, 0);
  await app.evaluate(({ app: electronApp, session }) => {
    const created: unknown[] = [];
    const scripts: string[] = [];
    electronApp.on('browser-window-created', (_event, window) => {
      window.webContents.stopPainting();
      const facts = { shown: true, defaultSession: window.webContents.session === session.defaultSession, preloadScripts: window.webContents.session.getPreloadScripts().length };
      created.push(facts);
      // Script is off in the page, so even the main process cannot run any there. Asked of the frame, as the same call on webContents waits
      // for the page to finish loading.
      window.webContents.once('dom-ready', () => {
        // At its creation no window is visible yet.
        facts.shown = window.isVisible();
        window.webContents.mainFrame.executeJavaScript('1 + 1').then(
          () => scripts.push('ran'),
          () => scripts.push('refused'),
        );
      });
    });
    Object.assign(globalThis, { createdWindows: created, drawScripts: scripts });
  });
  const opened = app.waitForEvent('window');
  const drawn = addSvg(assets, svg(`<rect width="40" height="40" fill="${orange}"/>`), [[5, 5]]);
  const drawPage = await opened;
  const inside = await drawPage.evaluate(async () => {
    const loads = await Promise.all(
      ['file:///', 'https://outside.invalid/'].map((url) =>
        fetch(url).then(
          () => 'loaded',
          () => 'failed',
        ),
      ),
    );
    const global = globalThis as unknown as Record<string, unknown>;
    return { bridge: typeof global['framequilt'], require: typeof global['require'], process: typeof global['process'], loads };
  });
  expect(inside).toEqual({ bridge: 'undefined', require: 'undefined', process: 'undefined', loads: ['failed', 'failed'] });
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { drawScripts: string[] }).drawScripts)).toEqual(['refused']);
  await app.evaluate(({ BrowserWindow }) => {
    for (const { webContents } of BrowserWindow.getAllWindows()) if (webContents.isOffscreen()) webContents.startPainting();
  });
  expect(await drawn).toBe('png 1320x1320 orange');
  expect(await app.evaluate(() => (globalThis as unknown as { createdWindows: unknown[] }).createdWindows)).toEqual([{ shown: false, defaultSession: false, preloadScripts: 0 }]);
  // Read before the session is asked below, as the recorder also counts a request that the session blocks.
  const record = await app.evaluate(() => structuredClone((globalThis as unknown as { offlineRecord: { requests: string[]; connections: string[] } }).offlineRecord));
  expect(record).toEqual({ requests: [], connections: [] });
  // The drawing's session lets nothing out but its own page and picture, asked from the main process itself.
  const asked = await app.evaluate(async ({ session }) =>
    Promise.all(
      ['file:///', 'data:text/plain,x', 'https://outside.invalid/', 'http://outside.invalid/'].map((url) =>
        session
          .fromPartition('framequilt-svg')
          .fetch(url)
          .then(
            () => 'loaded',
            (error: unknown) => String(error),
          ),
      ),
    ),
  );
  expect(asked).toEqual(Array(4).fill(expect.stringContaining('ERR_BLOCKED_BY_CLIENT')));
});

test('loads no file and no address that a drawing names', async () => {
  launched = await launch(['--host-resolver-rules=MAP * ~NOTFOUND'], undefined, { preload: join(import.meta.dirname, 'offline-recorder.js') });
  const { app, page, userData } = launched;
  const assets = await assetStore(page);
  // A red picture in the profile folder and one outside are not loaded: no red pixel is drawn, only the rest of the drawing.
  const redFile = join(userData, 'red.png');
  await writeFile(redFile, Buffer.from(redPng, 'base64'));
  const drawing = svg(
    `<rect width="40" height="40" fill="${orange}"/><image href="${pathToFileURL(redFile).href}" width="20" height="20"/><image href="${outside}/red.png" x="20" width="20" height="20"/><foreignObject y="20" width="40" height="20"><iframe xmlns="http://www.w3.org/1999/xhtml" src="${outside}/frame"/></foreignObject>`,
  );
  const drawn = await assets.evaluate(async (store, text) => {
    const added = await store.add(new TextEncoder().encode(text));
    const bitmap = added.ok ? await store.image(added.asset.sha256) : null;
    const context = bitmap && new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true });
    if (!bitmap || !context) return added.ok ? 'no bitmap' : added.error;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    let red = 0;
    for (let i = 0; i < data.length; i += 4) if ((data[i] ?? 0) > 200 && (data[i + 1] ?? 0) < 40 && (data[i + 2] ?? 0) < 40) red += 1;
    return `${String(bitmap.width)}x${String(bitmap.height)}, ${String(red)} red pixels`;
  }, drawing);
  expect(drawn).toBe('1320x1320, 0 red pixels');
  const record = await app.evaluate(() => structuredClone((globalThis as unknown as { offlineRecord: { requests: string[]; connections: string[] } }).offlineRecord));
  expect(record).toEqual({ requests: [], connections: [] });
});
