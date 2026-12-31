import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import type { Project } from '../../src/shared/model/types';
import type { Harness, RenderRequest } from './page/main';

export type GoldenCase = { name: string; fixture: string; slide: string; locale: string; /** Only these of `goldenSizeIds`; all of them when left out. */ sizeIds?: string[] };

// One slide each; together they cover every background type, devices, status bars, spanning, right-to-left and styled text, auto-fit, every badge and shape kind, flips, bundled objects, every bundled font and an imported one.
export const goldenCases: GoldenCase[] = [
  { name: 'headline-rtl', fixture: 'text', slide: 'Headline', locale: 'ar' },
  { name: 'device-flat', fixture: 'devices', slide: 'Flat', locale: 'en' },
  { name: 'status-island', fixture: 'devices', slide: 'Status island', locale: 'en' },
  { name: 'status-tilted', fixture: 'devices', slide: 'Status tilted', locale: 'en' },
  { name: 'status-tablet', fixture: 'devices', slide: 'Status tablet', locale: 'en' },
  { name: 'badges', fixture: 'elements', slide: 'Badges', locale: 'en' },
  { name: 'pattern', fixture: 'elements', slide: 'Dots', locale: 'en' },
  { name: 'shapes', fixture: 'elements', slide: 'Shapes', locale: 'en' },
  { name: 'flip', fixture: 'elements', slide: 'Flip', locale: 'en' },
  { name: 'objects', fixture: 'elements', slide: 'Objects', locale: 'en', sizeIds: ['android-phone'] },
  { name: 'mesh', fixture: 'golden', slide: 'Glow', locale: 'en' },
  { name: 'device-tilted', fixture: 'golden', slide: 'Tilted', locale: 'en' },
  { name: 'panorama-span', fixture: 'golden', slide: 'Shore one', locale: 'en' },
  { name: 'image-grain', fixture: 'golden', slide: 'Photo', locale: 'en' },
  { name: 'font-specimen', fixture: 'fonts', slide: 'Specimen', locale: 'en' },
  { name: 'type-styles', fixture: 'type', slide: 'Styles', locale: 'en' },
  { name: 'type-imported-font', fixture: 'type', slide: 'Imported', locale: 'en' },
  { name: 'type-rtl-start-end', fixture: 'type', slide: 'Directions', locale: 'ar' },
];

/** The font the `type` fixture names as imported, added to the page as the font picker would add it. */
export const addImportedFont = async (page: Page): Promise<void> => {
  const bytes = await readFile(join(import.meta.dirname, '../../src/renderer/assets/fonts/caveat/caveat-latin-wght-normal.woff2'));
  const loaded = await page.evaluate((base64) => (window as unknown as Harness).addFont(base64), bytes.toString('base64'));
  if (!loaded) throw new Error('The imported font did not load');
};

export const goldenSizeIds = ['iphone-6.9', 'android-phone', 'ipad-13'];

// The fixtures are checked against the schema and integrity rules by a unit test.
export const loadFixture = async (name: string): Promise<Project> =>
  JSON.parse(await readFile(join(import.meta.dirname, '../fixtures/render', `${name}.json`), 'utf8')) as Project;

export const caseRequest = async (golden: GoldenCase): Promise<Omit<RenderRequest, 'width' | 'height' | 'path'>> => {
  const project = await loadFixture(golden.fixture);
  const slide = project.slides.find((candidate) => candidate.name === golden.slide);
  if (!slide) throw new Error(`No slide ${golden.slide} in ${golden.fixture}.json`);
  return { project, slideId: slide.id, locale: golden.locale };
};

export type RunningHarness = {
  app: ElectronApplication;
  render: (request: RenderRequest) => Promise<{ png: Buffer; warnings: unknown[] }>;
  blockedRequests: () => Promise<string[]>;
  securityViolations: () => Promise<string[]>;
  attemptFetch: (url: string) => Promise<void>;
};

export const startHarness = async (): Promise<RunningHarness> => {
  // Without chromiumSandbox, Playwright adds --no-sandbox on Linux.
  const app = await electron.launch({ args: [join(import.meta.dirname, 'main.js')], chromiumSandbox: true });
  const page = await app.firstWindow();
  await page.waitForFunction(() => 'renderFixture' in window);
  await addImportedFont(page);
  return {
    app,
    render: async (request) => {
      const result = await page.evaluate((input) => (window as unknown as Harness).renderFixture(input), request);
      return { png: Buffer.from(result.png, 'base64'), warnings: result.warnings };
    },
    blockedRequests: () => app.evaluate(() => [...(globalThis as unknown as { blockedRequests: string[] }).blockedRequests]),
    securityViolations: () => page.evaluate(() => (window as unknown as Harness).securityViolations()),
    attemptFetch: (url) => page.evaluate((target) => (window as unknown as Harness).attemptFetch(target), url),
  };
};
