import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unzlibSync } from 'fflate';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { Project } from '../../src/shared/model/types';
import type { Harness, RenderRequest } from './page/main';

// Set to a folder path to also save every slide at both target sizes for a visual check.
const shotsDir = process.env['RENDER_SHOTS_DIR'];
const exportSize = { width: 1080, height: 1920 };
const targetSizes = [{ width: 1320, height: 2868 }, exportSize];
const previewSize = { width: 330, height: 717 };

// The fixtures are checked against the schema and integrity rules by a unit test.
const loadFixture = async (name: string): Promise<Project> =>
  JSON.parse(await readFile(join(import.meta.dirname, '../fixtures/render', `${name}.json`), 'utf8')) as Project;

const projects = { backgrounds: await loadFixture('backgrounds'), text: await loadFixture('text') };

const overflowLayerId = projects.text.slides[1]?.layers.find((layer) => layer.name === 'Too long')?.id;
const englishOnlyLayerId = projects.text.slides[0]?.layers.find((layer) => layer.name === 'English only')?.id;

const expectedWarnings = (fixture: keyof typeof projects, slideIndex: number, locale: string): unknown[] => {
  if (fixture === 'text' && slideIndex === 1) return [{ kind: 'text-overflow', layerId: overflowLayerId }];
  if (fixture === 'text' && locale === 'ar') return [{ kind: 'locale-fallback', layerId: englishOnlyLayerId }];
  return [];
};

const cases = Object.entries(projects).flatMap(([fixture, project]) =>
  project.slides.flatMap((slide, slideIndex) =>
    project.locales.map((locale) => ({
      label: `${fixture} / ${slide.name} / ${locale.code}`,
      file: `${fixture}-${slide.name.toLowerCase()}-${locale.code}`,
      project,
      slideId: slide.id,
      locale: locale.code,
      warnings: expectedWarnings(fixture as keyof typeof projects, slideIndex, locale.code),
    })),
  ),
);

type PngHeader = { width: number; height: number; bitDepth: number; colourType: number };

const readHeader = (png: Buffer): PngHeader => ({
  width: png.readUInt32BE(16),
  height: png.readUInt32BE(20),
  bitDepth: png.readUInt8(24),
  colourType: png.readUInt8(25),
});

// Reads back the RGB bytes written by the encoder, which uses the Up filter on every row.
const readPixels = (png: Buffer): Uint8Array => {
  const { width, height } = readHeader(png);
  const idat: Buffer[] = [];
  for (let offset = 8; offset < png.length; offset += 12 + png.readUInt32BE(offset)) {
    if (png.toString('latin1', offset + 4, offset + 8) === 'IDAT') idat.push(png.subarray(offset + 8, offset + 8 + png.readUInt32BE(offset)));
  }
  const raw = unzlibSync(Buffer.concat(idat));
  const row = width * 3;
  const pixels = new Uint8Array(row * height);
  for (let y = 0; y < height; y += 1) {
    for (let i = 0; i < row; i += 1) pixels[y * row + i] = ((raw[y * (row + 1) + 1 + i] ?? 0) + (y > 0 ? (pixels[(y - 1) * row + i] ?? 0) : 0)) & 0xff;
  }
  return pixels;
};

let app: ElectronApplication;
let page: Page;

const render = async (request: RenderRequest): Promise<{ png: Buffer; warnings: unknown[] }> => {
  const result = await page.evaluate((input) => (window as unknown as Harness).renderFixture(input), request);
  return { png: Buffer.from(result.png, 'base64'), warnings: result.warnings };
};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  // Without chromiumSandbox, Playwright adds --no-sandbox on Linux.
  app = await electron.launch({ args: [join(import.meta.dirname, 'main.js')], chromiumSandbox: true });
  page = await app.firstWindow();
  await page.waitForFunction(() => 'renderFixture' in window);
  if (shotsDir) await mkdir(shotsDir, { recursive: true });
});

test.afterAll(async () => {
  await app.close();
});

for (const { label, file, project, slideId, locale, warnings } of cases) {
  test(`${label}: writes an 8-bit RGB PNG of the exact target size`, async () => {
    for (const size of targetSizes) {
      const result = await render({ project, slideId, locale, ...size, path: 'export' });
      expect(readHeader(result.png)).toEqual({ ...size, bitDepth: 8, colourType: 2 });
      expect(result.warnings).toEqual(warnings);
      if (shotsDir) await writeFile(join(shotsDir, `${file}-${String(size.width)}x${String(size.height)}.png`), result.png);
    }
  });

  test(`${label}: gives identical bytes when rendered twice`, async () => {
    const request: RenderRequest = { project, slideId, locale, ...exportSize, path: 'export' };
    const first = await render(request);
    const second = await render(request);
    expect(second.png.equals(first.png)).toBe(true);
  });

  test(`${label}: gives identical bytes through the preview and export paths at one size`, async () => {
    const preview = await render({ project, slideId, locale, ...previewSize, path: 'preview' });
    const exported = await render({ project, slideId, locale, ...previewSize, path: 'export' });
    expect(readHeader(preview.png)).toEqual({ ...previewSize, bitDepth: 8, colourType: 2 });
    expect(exported.png.equals(preview.png)).toBe(true);
  });
}

test('a text layer too long for its box produces an overflow warning', async () => {
  const slideId = projects.text.slides[1]?.id ?? '';
  for (const locale of ['en', 'ar']) {
    const { warnings } = await render({ project: projects.text, slideId, locale, ...previewSize, path: 'export' });
    expect(warnings).toContainEqual({ kind: 'text-overflow', layerId: overflowLayerId });
  }
});

test('an image background darkened fully is black across the whole target', async () => {
  const project = structuredClone(projects.backgrounds);
  const slide = project.slides[4];
  if (slide?.background.type !== 'image') throw new Error('The fifth backgrounds slide must have an image background');
  slide.background = { ...slide.background, darken: 1, blur: 0 };
  delete slide.background.grain;
  slide.layers = [];
  for (const size of [previewSize, exportSize]) {
    const { png, warnings } = await render({ project, slideId: slide.id, locale: 'en', ...size, path: 'export' });
    expect(warnings).toEqual([]);
    expect(readPixels(png).every((value) => value === 0)).toBe(true);
  }
});
