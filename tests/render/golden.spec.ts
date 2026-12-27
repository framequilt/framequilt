import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { encodePng } from '../../src/renderer/engine/png';
import type { SizeSpec } from '../../src/shared/model/sizes';
import { caseRequest, goldenCases, goldenSizeIds, startHarness, type RunningHarness } from './harness';
import { compareRgb, deltaE, readInfo, readRgb } from './png';

// A pixel differs when its CIE76 distance is above this; a case fails when more than maxDifferent of its pixels differ.
const deltaEThreshold = 3;
const maxDifferent = 0.001;
const goldensDir = join(import.meta.dirname, 'goldens');
const resultsDir = join(import.meta.dirname, 'results');
const updating = process.env['UPDATE_GOLDENS'] === '1';
// Read as a file: Playwright's loader cannot import JSON without an import attribute.
const sizes = JSON.parse(await readFile(join(import.meta.dirname, '../../src/shared/sizes.json'), 'utf8')) as SizeSpec[];

const goldenPath = (name: string, sizeId: string): string => {
  const own = join(goldensDir, `${name}-${sizeId}.${process.platform}.png`);
  return existsSync(own) ? own : join(goldensDir, `${name}-${sizeId}.png`);
};

const expectRgbPng = (png: Buffer, width: number, height: number): void => {
  expect(readInfo(png)).toEqual({ width, height, bitDepth: 8, colourType: 2, srgb: true });
};

test.describe('golden comparison', () => {
  test('measures black against white as 100 and one level of red as below the threshold', () => {
    expect(deltaE([0, 0, 0], [255, 255, 255])).toBeCloseTo(100, 3);
    expect(deltaE([200, 30, 30], [201, 30, 30])).toBeLessThan(deltaEThreshold);
    expect(deltaE([200, 30, 30], [200, 60, 30])).toBeGreaterThan(deltaEThreshold);
  });

  test('decodes what the encoder writes and counts only pixels past the threshold', () => {
    const rgba = new Uint8ClampedArray([10, 20, 30, 255, 200, 100, 50, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
    const expected = readRgb(Buffer.from(encodePng({ width: 2, height: 2, data: rgba }, { r: 0, g: 0, b: 0 })));
    expect([...expected.pixels]).toEqual([10, 20, 30, 200, 100, 50, 0, 0, 0, 255, 255, 255]);
    const pixels = Uint8Array.from(expected.pixels);
    pixels.set([11, 20, 30], 0);
    pixels.set([0, 0, 255], 9);
    const { different, diff } = compareRgb({ ...expected, pixels }, expected, deltaEThreshold);
    expect(different).toBe(1);
    expect([...diff.subarray(12, 16)]).toEqual([255, 0, 0, 255]);
  });
});

test.describe('golden files', () => {
  test('every per-platform golden overrides a shared golden', async () => {
    const files = await readdir(goldensDir);
    const overrides = files.filter((file) => /\.(darwin|linux|win32)\.png$/.test(file));
    const orphans = overrides.filter((file) => !files.includes(file.replace(/\.(darwin|linux|win32)\.png$/, '.png')));
    expect(orphans).toEqual([]);
  });
});

test.describe('golden images', () => {
  let harness: RunningHarness;

  test.beforeAll(async () => {
    harness = await startHarness();
  });

  test.afterAll(async () => {
    await harness.app.close();
  });

  for (const golden of goldenCases) {
    test(`${golden.name} matches its golden image at every size`, async () => {
      // Slides that take part in spanning render on a canvas up to three slides wide.
      test.setTimeout(240_000);
      const request = await caseRequest(golden);
      for (const sizeId of golden.sizeIds ?? goldenSizeIds) {
        const size = sizes.find((candidate) => candidate.id === sizeId);
        if (!size) throw new Error(`Unknown size ${sizeId}`);
        const { width, height } = size;
        const actual = (await harness.render({ ...request, width, height, sizeId, path: 'export' })).png;
        expectRgbPng(actual, width, height);
        const file = `${golden.name}-${sizeId}`;
        if (updating) {
          await writeFile(join(goldensDir, `${file}.png`), actual);
          continue;
        }
        const path = goldenPath(golden.name, sizeId);
        if (!existsSync(path)) throw new Error(`No golden image at ${path}; run UPDATE_GOLDENS=1 pnpm test:render`);
        const expected = await readFile(path);
        expectRgbPng(expected, width, height);
        const { different, diff } = compareRgb(readRgb(actual), readRgb(expected), deltaEThreshold);
        const share = different / (width * height);
        if (share > maxDifferent) {
          await mkdir(resultsDir, { recursive: true });
          await writeFile(join(resultsDir, `${file}.actual.png`), actual);
          await writeFile(join(resultsDir, `${file}.diff.png`), encodePng({ width, height, data: diff }, { r: 0, g: 0, b: 0 }));
        }
        expect.soft(share, `${file}: ${String(different)} pixels (${(share * 100).toFixed(3)}%) differ by more than Delta E ${String(deltaEThreshold)}`).toBeLessThanOrEqual(maxDifferent);
      }
    });
  }
});
