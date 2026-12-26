import { rm } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { assetStore, launch, type Launched } from './launch';
import { lowestSample, perfLimit } from './limits';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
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

// Name, file and the error adding it must give. SVG files of every kind are refused unread; the others test that recognising a file
// stays fast whatever it holds.
const files: [string, number[] | Repeated, string][] = [
  ['a plain drawing', text(svg('<rect width="40" height="40" fill="#E8590C"/>')), 'svg-not-supported'],
  ['an inline script', text(svg(`<script>${run('script')}</script>`)), 'svg-not-supported'],
  ['an onload handler on the root', text(svg('', `width="40" height="40" onload="${run('onload')}"`)), 'svg-not-supported'],
  ['an outside image and style sheet', text(svg(`<style>@import url(${outside}/a.css);</style><image href="${outside}/b.png" width="40" height="40"/>`)), 'svg-not-supported'],
  ['a foreign object with HTML', text(svg(`<foreignObject width="40" height="40"><div xmlns="http://www.w3.org/1999/xhtml"><img src="${outside}/fo"/></div></foreignObject>`)), 'svg-not-supported'],
  ['a large square with a dash of a hundredth of a unit', text(svg('<rect x="10" y="10" width="1980" height="1980" fill="none" stroke="#000" stroke-width="4" stroke-dasharray="0.01"/>', big)), 'svg-not-supported'],
  ['a chain of 24 drop shadows', text(svg(`<filter id="f">${'<feDropShadow dx="2" dy="2" stdDeviation="30"/>'.repeat(24)}</filter><rect width="2000" height="2000" filter="url(#f)"/>`, big)), 'svg-not-supported'],
  ['a filter applied through a custom property', text(svg(`<style>:root{--f:url(#f)} rect{filter:var(--f)}</style><filter id="f"><feGaussianBlur stdDeviation="40"/></filter>${'<rect width="2000" height="2000"/>'.repeat(600)}`, big)), 'svg-not-supported'],
  ['groups with opacity nested 800 deep', text(svg(`${'<g opacity="0.99">'.repeat(800)}<rect width="2000" height="2000"/>${'</g>'.repeat(800)}`, big)), 'svg-not-supported'],
  ['nested uses ten wide and five deep', text(useChain(5, 10)), 'svg-not-supported'],
  ['a root with a namespace prefix', text('<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="40" height="40"/>'), 'svg-not-supported'],
  ['a byte order mark before the root', [0xef, 0xbb, 0xbf, ...text(svg(''))], 'svg-not-supported'],
  ['a root after a long DOCTYPE', text(`<!DOCTYPE svg [${'<!ENTITY e "x">'.repeat(2000)}]>${svg('')}`), 'svg-not-supported'],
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

type Measured = { outcome: string; blockMs: number; risenMb: number };

test('refuses every SVG unread and recognises any file quickly, running no script, loading nothing and making no element', async () => {
  test.setTimeout(240_000);
  launched = await launch(['--host-resolver-rules=MAP * ~NOTFOUND', '--js-flags=--expose-gc'], undefined, { preload: join(import.meta.dirname, 'offline-recorder.js') });
  const { app, page } = launched;
  const assets = await assetStore(page);
  await app.evaluate(({ app: electronApp }) => {
    const total = (): number => electronApp.getAppMetrics().reduce((sum, metric) => sum + metric.memory.workingSetSize, 0) / 1024;
    const memory = { base: total(), peak: total() };
    Object.assign(globalThis, { svgMemory: memory });
    setInterval(() => {
      memory.peak = Math.max(memory.peak, total());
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
  // Every file is refused before it is hashed, so a refused file stores nothing that could make a second add cheaper. Garbage
  // is collected first, so a repeat cannot reuse the memory an earlier add left behind and read lower than the first add.
  const measure = async (name: string, sample: number): Promise<Measured> => {
    await page.evaluate(() => {
      (globalThis as unknown as { gc: () => void }).gc();
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await app.evaluate(({ app: electronApp }) => {
      const memory = (globalThis as unknown as { svgMemory: { base: number; peak: number } }).svgMemory;
      memory.base = electronApp.getAppMetrics().reduce((sum, metric) => sum + metric.memory.workingSetSize, 0) / 1024;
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
      const result = await store.add((window as unknown as { file: Uint8Array<ArrayBuffer> }).file);
      await new Promise((resolve) => setTimeout(resolve, 20));
      clearInterval(timer);
      return { outcome: result.ok ? 'ok' : result.error, blockMs };
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    const risenMb = await app.evaluate(() => {
      const memory = (globalThis as unknown as { svgMemory: { base: number; peak: number } }).svgMemory;
      return memory.peak - memory.base;
    });
    const load = loadavg().map((value) => value.toFixed(2)).join(' ');
    console.log(`file ${name} sample ${String(sample)}: ${added.outcome}, block ${added.blockMs.toFixed(1)} ms, memory rise ${risenMb.toFixed(0)} MB; load average ${load}`);
    return { ...added, risenMb };
  };
  const results: Measured[] = [];
  for (const [name, file] of files) {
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
    const first = await measure(name, 1);
    let sample = 1;
    const blockMs = await lowestSample(first.blockMs, perfLimit(20, 'time'), async () => (await measure(name, (sample += 1))).blockMs);
    const risenMb = await lowestSample(first.risenMb, perfLimit(20, 'memory'), async () => (await measure(name, (sample += 1))).risenMb);
    results.push({ outcome: first.outcome, blockMs, risenMb });
  }
  expect(results.map(({ outcome }) => outcome)).toEqual(files.map(([, , expected]) => expected));
  for (const [index, { blockMs, risenMb }] of results.entries()) {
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
