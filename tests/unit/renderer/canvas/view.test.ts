import { describe, expect, it } from 'vitest';
import { clampZoom, fitView, maxZoom, minZoom, pixelSize, rulerTicks, slideBox, slidesInView, stepZoom, zoomAbout, type View } from '../../../../src/renderer/canvas/view';

const screenOf = (view: View, world: { x: number; y: number }) => ({ x: view.x + view.zoom * world.x, y: view.y + view.zoom * world.y });
const worldOf = (view: View, screen: { x: number; y: number }) => ({ x: (screen.x - view.x) / view.zoom, y: (screen.y - view.y) / view.zoom });

describe('clampZoom', () => {
  it.each([
    [0.1, minZoom],
    [0.25, 0.25],
    [1.3, 1.3],
    [5, maxZoom],
    [Number.NaN, 1],
  ])('clamps %s to %s', (zoom, expected) => {
    expect(clampZoom(zoom)).toBe(expected);
  });

  it('allows 25% to 200%', () => {
    expect([minZoom, maxZoom]).toEqual([0.25, 2]);
  });
});

describe('zoomAbout', () => {
  it('keeps the point under the pointer in place', () => {
    const view: View = { zoom: 0.8, x: 120, y: -40 };
    const pointer = { x: 333, y: 210 };
    const before = worldOf(view, pointer);
    const after = zoomAbout(view, 1.7, pointer);
    expect(after.zoom).toBe(1.7);
    const moved = screenOf(after, before);
    expect(moved.x).toBeCloseTo(pointer.x, 9);
    expect(moved.y).toBeCloseTo(pointer.y, 9);
  });

  it('clamps the zoom and still keeps the point in place', () => {
    const view: View = { zoom: 1.5, x: 0, y: 0 };
    const after = zoomAbout(view, 9, { x: 100, y: 100 });
    expect(after.zoom).toBe(2);
    expect(screenOf(after, worldOf(view, { x: 100, y: 100 })).x).toBeCloseTo(100, 9);
  });

  it('returns the same view when the zoom does not change', () => {
    const view: View = { zoom: 2, x: 5, y: 6 };
    expect(zoomAbout(view, 3, { x: 0, y: 0 })).toBe(view);
  });
});

describe('stepZoom', () => {
  it.each([
    [1, 1, 1.25],
    [1, -1, 0.75],
    [0.8, 1, 1],
    [0.8, -1, 0.75],
    [2, 1, 2],
    [0.25, -1, 0.25],
  ])('from %s in direction %s goes to %s', (zoom, direction, expected) => {
    expect(stepZoom({ zoom, x: 0, y: 0 }, direction as 1 | -1, { x: 0, y: 0 }).zoom).toBe(expected);
  });
});

describe('fitView', () => {
  it('centres the box in the viewport at the largest zoom that shows all of it', () => {
    const view = fitView({ x: 400, y: 0, width: 300, height: 640 }, { width: 1000, height: 600 }, 20);
    expect(view.zoom).toBeCloseTo(560 / 640, 9);
    const centre = screenOf(view, { x: 550, y: 320 });
    expect(centre.x).toBeCloseTo(500, 9);
    expect(centre.y).toBeCloseTo(300, 9);
  });

  it('clamps the fit zoom to the allowed range', () => {
    expect(fitView({ x: 0, y: 0, width: 10, height: 10 }, { width: 1000, height: 1000 }, 0).zoom).toBe(2);
    expect(fitView({ x: 0, y: 0, width: 10000, height: 10000 }, { width: 100, height: 100 }, 0).zoom).toBe(0.25);
  });
});

describe('slideBox', () => {
  it('places slides side by side with the longer design side at 640 units', () => {
    expect(slideBox({ width: 1320, height: 2640 }, 0)).toEqual({ x: 0, y: 0, width: 320, height: 640 });
    expect(slideBox({ width: 1320, height: 2640 }, 2)).toEqual({ x: 2 * (320 + 48), y: 0, width: 320, height: 640 });
    expect(slideBox({ width: 2000, height: 1000 }, 0)).toEqual({ x: 0, y: 0, width: 640, height: 320 });
  });
});

describe('rulerTicks', () => {
  it('labels round design units at least 56 CSS px apart, placed from the slide origin', () => {
    // 0.25 px per design unit: 200 units would be 50 px, so the step is 500 units.
    const ticks = rulerTicks(100, 0.25, 0, 400);
    expect(ticks.step).toBe(500);
    expect(ticks.major.map((tick) => tick.value)).toEqual([-500, 0, 500, 1000]);
    expect(ticks.major.map((tick) => tick.at)).toEqual([-25, 100, 225, 350]);
  });

  it('adds four minor ticks between labelled ones', () => {
    const ticks = rulerTicks(0, 1, 0, 100);
    expect(ticks.step).toBe(100);
    expect(ticks.minor.map((tick) => tick.at)).toEqual([20, 40, 60, 80]);
  });
});

describe('slidesInView', () => {
  // Slides of 320 by 640 world units, 368 apart.
  const design = { width: 1320, height: 2640 };

  it.each([
    ['the slides that cross the viewport and one neighbour each side', { zoom: 1, x: -400, y: 0 }, 800, 10, [0, 1, 2, 3, 4]],
    ['one neighbour past the last slide on screen', { zoom: 1, x: 0, y: 0 }, 300, 10, [0, 1]],
    ['the slides near the end of the strip', { zoom: 0.5, x: -1500, y: 0 }, 400, 10, [7, 8, 9]],
    ['nothing past the strip', { zoom: 1, x: 5000, y: 0 }, 800, 3, []],
    ['nothing when the whole strip is off to the left', { zoom: 1, x: -1150, y: 0 }, 800, 3, []],
  ])('returns %s', (_name, view, width, count, expected) => {
    expect(slidesInView(view, width, design, count)).toEqual(expected);
  });
});

describe('pixelSize', () => {
  it.each([
    [1, 1, { width: 320, height: 640 }],
    [1, 2, { width: 640, height: 1280 }],
    [0.25, 1.5, { width: 120, height: 240 }],
  ])('at zoom %s and pixel ratio %s is %o', (zoom, dpr, expected) => {
    expect(pixelSize({ width: 1320, height: 2640 }, zoom, dpr)).toEqual(expected);
  });

  it('keeps the design aspect ratio after rounding', () => {
    const { width, height } = pixelSize({ width: 1320, height: 2868 }, 0.46, 2);
    expect(height).toBe(Math.round((width * 2868) / 1320));
  });
});
