import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Context2D } from '../../../../src/renderer/engine/canvas';
import { diagonalCoverage, drawPattern, lineCoverage, markCentres } from '../../../../src/renderer/engine/pattern';

const rounded = (values: ArrayLike<number>): number[] => Array.from(values, (value) => Math.round(value * 1e9) / 1e9);

describe('lineCoverage', () => {
  it('gives each pixel the length of line inside it', () => {
    expect(rounded(lineCoverage(4, 2, 100, 0.5))).toEqual([0, 0.25, 0.25, 0]);
  });

  it('adds the lines that share a pixel, including those centred before the first pixel', () => {
    expect(rounded(lineCoverage(3, -0.25, 0.5, 0.25))).toEqual([0.5, 0.5, 0.5]);
  });
});

describe('diagonalCoverage', () => {
  it('splits a band one pixel wide between the two diagonals it crosses', () => {
    expect(rounded(diagonalCoverage(6, 3, 100, 1))).toEqual([0, 0, 0.5, 0.5, 0, 0]);
  });

  it('spreads exactly the band width over the diagonals', () => {
    const sum = diagonalCoverage(30, 10.3, 100, 0.7).reduce((total, value) => total + value, 0);
    expect(sum).toBeCloseTo(0.7, 12);
  });

  it('repeats the band every period, before and after the origin', () => {
    const values = diagonalCoverage(40, 17.25, 6.5, 2.1);
    for (let n = 0; n + 13 < 40; n += 1) expect(values[n + 13]).toBeCloseTo(values[n] ?? Number.NaN, 12);
  });
});

describe('markCentres', () => {
  it('rounds each centre to the nearest step of a pixel', () => {
    expect(markCentres(0.3, 10, 20, 0, 4)).toEqual([
      { pixel: 5, step: 1 },
      { pixel: 15, step: 1 },
    ]);
  });

  it('includes the marks within reach of either end', () => {
    expect(markCentres(0, 10, 20, 6, 4)).toEqual([
      { pixel: -5, step: 0 },
      { pixel: 5, step: 0 },
      { pixel: 15, step: 0 },
      { pixel: 25, step: 0 },
    ]);
  });

  it('gives the same steps for a range moved by whole pixels', () => {
    const wide = markCentres(-3.718, 7.3125 * 1.434, 3000, 4, 16);
    const moved = markCentres(-3.718 - 1320, 7.3125 * 1.434, 1000, 4, 16).map(({ pixel, step }) => ({ pixel: pixel + 1320, step }));
    expect(moved.length).toBeGreaterThan(90);
    expect(wide).toEqual(expect.arrayContaining(moved));
  });
});

describe('drawPattern', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, 0, -1])('draws only the ground for a scale of %s', (scale) => {
    const drawn: string[] = [];
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        constructor(
          readonly width: number,
          readonly height: number,
        ) {
          // Browsers reject a size that is not a finite number.
          if (!Number.isFinite(width) || !Number.isFinite(height)) throw new TypeError('Value is not of type unsigned long');
          drawn.push('offscreen canvas');
        }
        getContext() {
          return new Proxy({ canvas: this }, { get: (target, key) => (key === 'canvas' ? target.canvas : () => undefined) });
        }
      },
    );
    const ctx = {
      canvas: { width: 40, height: 30 },
      save: () => undefined,
      restore: () => undefined,
      setTransform: () => undefined,
      fillRect: (...area: number[]) => drawn.push(`fillRect ${area.join(' ')}`),
      drawImage: () => drawn.push('drawImage'),
    } as unknown as Context2D;
    const known = drawPattern(ctx, { type: 'pattern', patternId: 'dots', scale, opacity: 0.6, colours: ['#0B3954', '#BFD7EA'] }, { scale: 1, x: 0, y: 0 });
    expect(known).toBe(true);
    expect(drawn).toEqual(['fillRect 0 0 40 30']);
  });
});
