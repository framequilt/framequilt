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

// At scale 1 the marks are 48 pixels apart: dots centred on (24, 24), stripes from x + y = 0 to 16.8, grid lines from -1.44 to 1.44 about 0 and 48.
const flatPixels = {
  dots: { mark: [[24, 24]], ground: [[0, 0]] },
  stripes: { mark: [[4, 4]], ground: [[12, 12]] },
  // Inside a vertical line alone and at a crossing, and inside each line where the other covers only part of the pixel row or column.
  grid: { mark: [[0, 20], [0, 0], [48, 46], [48, 49], [46, 48], [49, 48]], ground: [[24, 24]] },
} as const;

for (const [patternId, { mark, ground }] of Object.entries(flatPixels)) {
  test(`a ${patternId} pattern colours the inside of a mark and the ground exactly like a plain fill, at every opacity step of 1/64`, async () => {
    const page = await harness.app.firstWindow();
    const differences: string[] = [];
    for (const [groundColour, markColour] of [
      ['#0B3954', '#BFD7EA'],
      ['#F4F1FF', '#7C6CF0'],
      ['#0B395480', '#BFD7EAC0'],
    ] as const) {
      for (let step = 0; step <= 64; step += 1) {
        const opacity = step / 64;
        const pixelAt = await renderBackground({ type: 'pattern', patternId, scale: 1, opacity, colours: [groundColour, markColour] });
        const plain = await page.evaluate(
          ({ under, over, alpha }) => {
            const ctx = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
            if (!ctx) throw new Error('No 2D context');
            // Over black, the way the PNG encoder flattens a translucent pixel.
            const flattened = (): number[] => {
              const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
              return [r, g, b].map((value) => Math.floor((value * a + 127) / 255));
            };
            ctx.fillStyle = under;
            ctx.fillRect(0, 0, 1, 1);
            const groundOnly = flattened();
            ctx.globalAlpha = alpha;
            ctx.fillStyle = over;
            ctx.fillRect(0, 0, 1, 1);
            return { groundOnly, filled: flattened() };
          },
          { under: groundColour, over: markColour, alpha: opacity },
        );
        for (const [points, expected] of [
          [mark, plain.filled],
          [ground, plain.groundOnly],
        ] as const) {
          for (const [x, y] of points) {
            const actual = pixelAt(x, y);
            if (actual.join() !== expected.join()) differences.push(`${groundColour}/${markColour} at ${String(step)}/64, (${String(x)}, ${String(y)}): ${actual.join()} for ${expected.join()}`);
          }
        }
      }
    }
    expect(differences).toEqual([]);
  });
}
