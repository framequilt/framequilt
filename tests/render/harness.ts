import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { _electron as electron, type ElectronApplication } from '@playwright/test';
import type { Project } from '../../src/shared/model/types';
import type { Harness, RenderRequest } from './page/main';

export type GoldenCase = { name: string; fixture: string; slide: string; locale: string };

// One slide each; together they cover every background type, devices, spanning, right-to-left and styled text, auto-fit, every badge and shape kind, flips and every bundled font.
export const goldenCases: GoldenCase[] = [
  { name: 'headline-rtl', fixture: 'text', slide: 'Headline', locale: 'ar' },
  { name: 'device-flat', fixture: 'devices', slide: 'Flat', locale: 'en' },
  { name: 'badges', fixture: 'elements', slide: 'Badges', locale: 'en' },
  { name: 'pattern', fixture: 'elements', slide: 'Dots', locale: 'en' },
  { name: 'shapes', fixture: 'elements', slide: 'Shapes', locale: 'en' },
  { name: 'flip', fixture: 'elements', slide: 'Flip', locale: 'en' },
  { name: 'mesh', fixture: 'golden', slide: 'Glow', locale: 'en' },
  { name: 'device-tilted', fixture: 'golden', slide: 'Tilted', locale: 'en' },
  { name: 'panorama-span', fixture: 'golden', slide: 'Shore one', locale: 'en' },
  { name: 'image-grain', fixture: 'golden', slide: 'Photo', locale: 'en' },
  { name: 'font-specimen', fixture: 'fonts', slide: 'Specimen', locale: 'en' },
];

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
