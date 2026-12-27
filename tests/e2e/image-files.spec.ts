import { rm, writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type JSHandle } from '@playwright/test';
import type { AssetStore } from '../../src/renderer/asset-store';
import { svgLimits } from '../../src/shared/ipc';
import { assetStore, close, launch, type Bridge, type Launched } from './launch';
import { lowestSample, perfLimit } from './limits';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

const ns = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';
const svg = (body: string, attributes = 'width="40" height="40"'): string => `<svg ${ns} ${attributes}>${body}</svg>`;
// Every outside address is one that cannot resolve; the app also runs with every host name mapped to nothing.
const outside = 'https://outside.invalid';
// A script that ran would set this flag on the page, ask for an address and add an element to the page.
const run = (key: string): string => `top.svgRan='${key}';parent.svgRan='${key}';fetch('${outside}/${key}');document.body.append(document.createElement('svg'));`;
const big = 'width="2000" height="2000"';
const useChain = (levels: number, fan: number): string => {
  let defs = '<rect id="g0" width="4" height="4" fill="#E8590C"/>';
  for (let level = 1; level <= levels; level += 1) defs += `<g id="g${String(level)}">${Array.from({ length: fan }, (_, k) => `<use href="#g${String(level - 1)}" x="${String(k)}"/>`).join('')}</g>`;
  return svg(`<defs>${defs}</defs><use href="#g${String(levels)}"/>`, big);
};
const text = (value: string): number[] => [...new TextEncoder().encode(value)];
// Large files are built in the page from a head and a repeated pattern, so they never pass through the test runner.
type Repeated = { head?: number[]; pattern: string; length: number };
const u32be = (value: number): number[] => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];

// A heavy drawing may finish in time on one machine and not on another; either way it ends within the time limit.
const drawnOrRefused = ['ok', 'svg-not-drawn'] as const;
// A drawing with no visible pixel is refused, so each drawing below shows at least this.
const mark = '<rect width="4" height="4" fill="#E8590C"/>';

// Name, file and the outcome adding it must give. SVG files are drawn outside the page, where no script runs and nothing loads; the
// others test that recognising a file stays fast whatever it holds.
const files: [string, number[] | Repeated, string | typeof drawnOrRefused][] = [
  ['a plain drawing', text(svg('<rect width="40" height="40" fill="#E8590C"/>')), 'ok'],
  ['an inline script', text(svg(`${mark}<script>${run('script')}</script>`)), 'ok'],
  ['an onload handler on the root', text(svg(mark, `width="40" height="40" onload="${run('onload')}"`)), 'ok'],
  ['an outside image and style sheet', text(svg(`${mark}<style>@import url(${outside}/a.css);</style><image href="${outside}/b.png" width="40" height="40"/>`)), 'ok'],
  ['a foreign object with HTML', text(svg(`${mark}<foreignObject width="40" height="40"><div xmlns="http://www.w3.org/1999/xhtml"><img src="${outside}/fo"/></div></foreignObject>`)), 'ok'],
  ['a large square with a dash of a hundredth of a unit', text(svg('<rect x="10" y="10" width="1980" height="1980" fill="none" stroke="#000" stroke-width="4" stroke-dasharray="0.01"/>', big)), drawnOrRefused],
  ['a chain of 24 drop shadows', text(svg(`<filter id="f">${'<feDropShadow dx="2" dy="2" stdDeviation="30"/>'.repeat(24)}</filter><rect width="2000" height="2000" filter="url(#f)"/>`, big)), drawnOrRefused],
  ['a filter applied through a custom property', text(svg(`<style>:root{--f:url(#f)} rect{filter:var(--f)}</style><filter id="f"><feGaussianBlur stdDeviation="40"/></filter>${'<rect width="2000" height="2000"/>'.repeat(600)}`, big)), drawnOrRefused],
  ['groups with opacity nested 800 deep', text(svg(`${mark}${'<g opacity="0.99">'.repeat(800)}<rect width="2000" height="2000"/>${'</g>'.repeat(800)}`, big)), drawnOrRefused],
  ['nested uses ten wide and five deep', text(useChain(5, 10)), drawnOrRefused],
  ['a root with a namespace prefix', text('<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="40" height="40"><svg:rect width="4" height="4" fill="#E8590C"/></svg:svg>'), 'ok'],
  ['a byte order mark before the root', [0xef, 0xbb, 0xbf, ...text(svg(mark))], 'ok'],
  ['a root after a long DOCTYPE', text(`<!DOCTYPE svg [${'<!ENTITY e "x">'.repeat(2000)}]>${svg(mark)}`), 'ok'],
  ['30 comments before an HTML root', text(`${'<!-- -->'.repeat(30)}<html>`), 'unsupported-format'],
  ['200 comments before an HTML root', text(`${'<!-- -->'.repeat(200)}<html>`), 'unsupported-format'],
  ['5,000 comments before an SVG root', text(`${'<!-- a comment -->'.repeat(5000)}${svg('')}`), 'unsupported-format'],
  ['a megabyte of <!', { pattern: '<!', length: 1024 * 1024 }, 'unsupported-format'],
  ['50 MB of <', { pattern: '<', length: 50_000_000 }, 'unsupported-format'],
  ['a JPEG of 50 MB of fill bytes', { head: [0xff, 0xd8], pattern: '\xff', length: 50_000_000 }, 'unreadable'],
  ['an AVIF of millions of empty boxes', { head: [...u32be(16), ...text('ftypavif'), 0, 0, 0, 0], pattern: '\x00\x00\x00\x08free', length: 50_000_000 }, 'unreadable'],
  ['a 50 MB list of file brands', { head: [...u32be(50_000_000), ...text('ftyp')], pattern: 'mif1', length: 50_000_000 }, 'unsupported-format'],
  ['SVG text in UTF-16', [0xff, 0xfe, ...text(svg('')).flatMap((code) => [code, 0])], 'unsupported-format'],
];

type Measured = { outcome: string; addMs: number; blockMs: number; risenMb: number };
type Totals = { app: number; editor: number };
type SvgMemory = { base: Totals; peak: Totals; totals: () => Totals };

test('draws every SVG outside the page or refuses it in time, and recognises any file quickly, running no script, loading nothing and making no element', async () => {
  test.setTimeout(240_000);
  launched = await launch(['--host-resolver-rules=MAP * ~NOTFOUND', '--js-flags=--expose-gc'], undefined, { preload: join(import.meta.dirname, 'offline-recorder.js') });
  const { app, page } = launched;
  const assets = await assetStore(page);
  // Memory of the whole app, and of the editor window's own process alone. An SVG is drawn in a process of its own with the help of the
  // main and GPU processes, which the whole app counts; what the editor itself takes on is the second number.
  await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    const editor = BrowserWindow.getAllWindows()[0]?.webContents.getOSProcessId();
    const totals = () => {
      const metrics = electronApp.getAppMetrics();
      const sum = (list: typeof metrics): number => list.reduce((total, metric) => total + metric.memory.workingSetSize, 0) / 1024;
      return { app: sum(metrics), editor: sum(metrics.filter((metric) => metric.pid === editor)) };
    };
    const memory = { base: totals(), peak: totals(), totals };
    Object.assign(globalThis, { svgMemory: memory });
    setInterval(() => {
      const now = totals();
      memory.peak = { app: Math.max(memory.peak.app, now.app), editor: Math.max(memory.peak.editor, now.editor) };
    }, 10);
  });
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
  // A refused file stores nothing that makes a repeat cheaper; a repeat of a drawn file gets a trailing comment, so it is drawn again.
  // Garbage is collected first, so a repeat cannot reuse memory an earlier add left behind and read lower than the first.
  const measure = async (name: string, sample: number, drawn: boolean): Promise<Measured> => {
    if (drawn && sample > 1) {
      await page.evaluate((count) => {
        const holder = window as unknown as { file: Uint8Array<ArrayBuffer> };
        const tail = new TextEncoder().encode(`<!-- ${String(count)} -->`);
        const next = new Uint8Array(holder.file.length + tail.length);
        next.set(holder.file);
        next.set(tail, holder.file.length);
        holder.file = next;
      }, sample);
    }
    await page.evaluate(() => {
      (globalThis as unknown as { gc: () => void }).gc();
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await app.evaluate(() => {
      const memory = (globalThis as unknown as { svgMemory: SvgMemory }).svgMemory;
      memory.base = memory.totals();
      memory.peak = memory.base;
    });
    const added = await assets.evaluate(async (store) => {
      // The longest gap between ticks of a 2 ms timer is the longest time the page could not answer.
      let last = performance.now();
      let blockMs = 0;
      const timer = setInterval(() => {
        const now = performance.now();
        blockMs = Math.max(blockMs, now - last);
        last = now;
      }, 2);
      const started = performance.now();
      const result = await store.add((window as unknown as { file: Uint8Array<ArrayBuffer> }).file);
      const addMs = performance.now() - started;
      await new Promise((resolve) => setTimeout(resolve, 20));
      clearInterval(timer);
      const pictureMb = result.ok ? ((result.asset.width ?? 0) * (result.asset.height ?? 0) * 4) / 1024 / 1024 : 0;
      return { outcome: result.ok ? 'ok' : result.error, addMs, blockMs, pictureMb };
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    const risen = await app.evaluate(() => {
      const { base, peak } = (globalThis as unknown as { svgMemory: SvgMemory }).svgMemory;
      return { app: peak.app - base.app, editor: peak.editor - base.editor };
    });
    // A file that goes to be drawn is held to what the editor takes on beyond decoding the picture it gets back, which costs the same as
    // adding a PNG of that size and is bounded by the raster size; any other file is held to the whole app's rise.
    const risenMb = drawn ? risen.editor - added.pictureMb : risen.app;
    const load = loadavg().map((value) => value.toFixed(2)).join(' ');
    console.log(`file ${name} sample ${String(sample)}: ${added.outcome} in ${added.addMs.toFixed(0)} ms, block ${added.blockMs.toFixed(1)} ms, memory rise ${risen.app.toFixed(0)} MB in the app, ${risen.editor.toFixed(0)} MB in the editor with a picture of ${added.pictureMb.toFixed(0)} MB; load average ${load}`);
    return { outcome: added.outcome, addMs: added.addMs, blockMs: added.blockMs, risenMb };
  };
  const results: Measured[] = [];
  for (const [name, file, expected] of files) {
    const drawn = expected === 'ok' || Array.isArray(expected);
    // The file goes into the page first, so the measurement covers only add.
    await page.evaluate((bytes) => {
      if (Array.isArray(bytes)) {
        Object.assign(window, { file: new Uint8Array(bytes) });
        return;
      }
      const repeated = new Uint8Array(bytes.length);
      for (let i = 0; i < repeated.length; i += 1) repeated[i] = bytes.pattern.charCodeAt(i % bytes.pattern.length);
      repeated.set(bytes.head ?? []);
      Object.assign(window, { file: repeated });
    }, file);
    const first = await measure(name, 1, drawn);
    let sample = 1;
    const blockMs = await lowestSample(first.blockMs, perfLimit(20, 'time'), async () => (await measure(name, (sample += 1), drawn)).blockMs);
    const risenMb = await lowestSample(first.risenMb, perfLimit(20, 'memory'), async () => (await measure(name, (sample += 1), drawn)).risenMb);
    results.push({ outcome: first.outcome, addMs: first.addMs, blockMs, risenMb });
  }
  const outcomes = results.map(({ outcome }, index) => {
    const expected = files[index]?.[2];
    return Array.isArray(expected) && expected.includes(outcome) ? expected : outcome;
  });
  expect(outcomes).toEqual(files.map(([, , expected]) => expected));
  for (const [index, { addMs, blockMs, risenMb }] of results.entries()) {
    // A drawing is ended at the time limit; the second allowed past it covers starting and closing its window.
    expect(addMs, files[index]?.[0]).toBeLessThan(svgLimits.drawMs + 2000);
    expect(blockMs, files[index]?.[0]).toBeLessThan(perfLimit(20, 'time'));
    expect(risenMb, files[index]?.[0]).toBeLessThan(perfLimit(20, 'memory'));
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

// Two hundred chained page-sized shadows: far more drawing than the time limit allows, from a file of ten kilobytes.
const neverEnds = svg(`<filter id="f">${'<feDropShadow dx="2" dy="2" stdDeviation="30"/>'.repeat(200)}</filter><rect width="2000" height="2000" filter="url(#f)"/>`, big);

// Page-sized blurs grow the graphics process the app shares, and many small shapes grow the drawing's own; each stays under its cap.
const blursAndShapes = svg(
  `<filter id="f"><feGaussianBlur stdDeviation="80"/></filter><g opacity="0.9">${'<rect width="4000" height="4000" filter="url(#f)"/>'.repeat(600)}</g>${'<rect width="3" height="3" x="1" y="1" fill="#E8590C"/>'.repeat(120_000)}`,
  'width="4096" height="4096"',
);

// Name, file, and the shortest and longest time the refusal may take: past the time limit, or before it when memory runs out first.
const endless: [string, string, number, number][] = [
  ['does not finish within the time limit', neverEnds, svgLimits.drawMs, svgLimits.drawMs + 2000],
  ['outgrows the memory cap of its process', useChain(5, 10), 0, svgLimits.drawMs],
  // Without a graphics card the blurs are slower, and the time limit may end the drawing first.
  ['outgrows the memory cap it shares with the graphics process', blursAndShapes, 0, svgLimits.drawMs + 2000],
];
for (const [name, text, shortest, longest] of endless) {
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
    expect(outcome).toBe('svg-not-drawn');
    expect(ms).toBeGreaterThanOrEqual(shortest);
    expect(ms).toBeLessThan(longest);
    await expect.poll(() => drawWindowsLeft(app), { timeout: 3000 }).toEqual({ windows: 0, processes: 0, seen: 1 });
    // The next drawing gets a fresh window and succeeds.
    expect(await addSvg(assets, svg(`<rect width="40" height="40" fill="${orange}"/>`), [[5, 5]])).toBe('png 1320x1320 orange');
  });
}

test('opens the editor again on activate when it was closed while a drawing runs', async () => {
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
  const reopened = app.waitForEvent('window');
  await app.evaluate(({ app: electronApp }) => {
    electronApp.emit('activate');
  });
  await expect((await reopened).getByRole('tablist')).toBeVisible();
});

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
  const { app, page, userData } = launched;
  const assets = await assetStore(page);
  await app.evaluate(({ app: electronApp, session }) => {
    const created: unknown[] = [];
    const scripts: string[] = [];
    electronApp.on('browser-window-created', (_event, window) => {
      created.push({ shown: window.isVisible(), defaultSession: window.webContents.session === session.defaultSession, preloadScripts: window.webContents.session.getPreloadScripts().length });
      // Script is off in the page, so even the main process cannot run any there.
      window.webContents.once('dom-ready', () => {
        window.webContents.executeJavaScript('1 + 1').then(
          () => scripts.push('ran'),
          () => scripts.push('refused'),
        );
      });
    });
    Object.assign(globalThis, { createdWindows: created, drawScripts: scripts });
  });
  // Tens of thousands of blurs keep the window open for a while with its page idle, so it can be looked inside.
  const slowToDraw = svg(`<filter id="f"><feGaussianBlur stdDeviation="40"/></filter>${'<rect width="2000" height="2000" filter="url(#f)"/>'.repeat(50_000)}`, big);
  const opened = app.waitForEvent('window');
  const slow = assets.evaluate(async (store, text) => {
    const added = await store.add(new TextEncoder().encode(text));
    return added.ok || added.error === 'svg-not-drawn';
  }, slowToDraw);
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
  expect(await slow).toBe(true);
  expect(await app.evaluate(() => (globalThis as unknown as { createdWindows: unknown[] }).createdWindows)).toEqual([{ shown: false, defaultSession: false, preloadScripts: 0 }]);
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { drawScripts: string[] }).drawScripts)).toEqual(['refused']);
  // The drawing's session lets nothing out but its own page and picture, asked from the main process itself.
  const asked = await app.evaluate(async ({ session }) =>
    Promise.all(
      ['file:///', 'data:text/plain,x'].map((url) =>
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
  expect(asked).toEqual([expect.stringContaining('ERR_BLOCKED_BY_CLIENT'), expect.stringContaining('ERR_BLOCKED_BY_CLIENT')]);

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
