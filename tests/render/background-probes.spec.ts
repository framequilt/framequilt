import { expect, test } from '@playwright/test';
import type { Background, Project } from '../../src/shared/model/types';
import { loadFixture, startHarness, type RunningHarness } from './harness';
import { readRgb } from './png';

// A 400 x 400 design rendered at 400 x 400, so one design unit is one pixel and the pixel centre sits at +0.5.
const side = 400;
const tolerance = 3;
type Rgb = [number, number, number];

let harness: RunningHarness;
let base: Project;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  harness = await startHarness();
  base = await loadFixture('golden');
});

test.afterAll(async () => {
  await harness.app.close();
});

const renderBackground = async (background: Background): Promise<(x: number, y: number) => Rgb> => {
  const project = structuredClone(base);
  const [group] = project.sizeGroups;
  const [slide] = project.slides;
  if (!group || !slide) throw new Error('The golden fixture needs a size group and a slide');
  group.designSpace = { width: side, height: side };
  project.slides = [{ ...slide, background, layers: [] }];
  const { png } = await harness.render({ project, slideId: slide.id, locale: 'en', width: side, height: side, path: 'export' });
  const { pixels } = readRgb(png);
  return (x, y) => {
    const i = (y * side + x) * 3;
    return [pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0];
  };
};

const distance = (x: number, y: number, cx: number, cy: number): number => Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
const mix = (from: Rgb, to: Rgb, t: number): Rgb => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];

const expectNear = (actual: Rgb, expected: Rgb, where: string): void => {
  const off = Math.max(...actual.map((value, c) => Math.abs(value - (expected[c] ?? 0))));
  expect(off, `${where}: got ${actual.join(',')}, model ${expected.map(Math.round).join(',')}`).toBeLessThanOrEqual(tolerance);
};

test('a radial gradient matches its model at the centre, half the radius and just inside the radius', async () => {
  const red: Rgb = [255, 0, 0];
  const blue: Rgb = [0, 0, 255];
  // Radius 0.5 of the larger side: 200 pixels about the centre (200, 200).
  const pixelAt = await renderBackground({
    type: 'gradient',
    kind: 'radial',
    x: 0.5,
    y: 0.5,
    radius: 0.5,
    stops: [
      { colour: '#FF0000', position: 0 },
      { colour: '#0000FF', position: 1 },
    ],
  });
  for (const [x, y, where] of [
    [200, 200, 'centre'],
    [300, 200, 'half the radius'],
    [200, 389, 'just inside the radius'],
  ] as const) {
    expectNear(pixelAt(x, y), mix(red, blue, Math.min(distance(x, y, 200, 200) / 200, 1)), where);
  }
});

// Glow alpha is 1 - smoothstep(t) at t = 0, 0.25, 0.5, 0.75 and 1, linear in between, times the glow opacity.
const glowAlpha = (t: number): number => {
  const knots = [0, 0.25, 0.5, 0.75, 1].map((k) => 1 - k * k * (3 - 2 * k));
  if (t >= 1) return 0;
  const i = Math.floor(t * 4);
  const [from = 0, to = 0] = knots.slice(i, i + 2);
  return from + (to - from) * (t * 4 - i);
};

test('a mesh glow matches its model at a far corner, its centre and half its radius', async () => {
  const ground: Rgb = [32, 32, 64];
  const green: Rgb = [0, 255, 0];
  const opacity = 0.8;
  // Centre (100, 100), radius 0.5 of the larger side: 200 pixels.
  const pixelAt = await renderBackground({
    type: 'mesh',
    base: '#202040',
    glows: [{ colour: '#00FF00', x: 0.25, y: 0.25, radius: 0.5, opacity }],
  });
  for (const [x, y, where] of [
    [399, 399, 'far corner'],
    [100, 100, 'glow centre'],
    [200, 100, 'half the radius'],
  ] as const) {
    expectNear(pixelAt(x, y), mix(ground, green, opacity * glowAlpha(distance(x, y, 100, 100) / 200)), where);
  }
});
