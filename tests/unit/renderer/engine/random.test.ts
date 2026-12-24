import { describe, expect, it } from 'vitest';
import { pixelNoise, seededRandom } from '../../../../src/renderer/engine/random';

const take = (next: () => number, count: number): number[] => Array.from({ length: count }, next);

describe('seededRandom', () => {
  it('repeats the same sequence for the same seed', () => {
    expect(take(seededRandom('slide-a'), 8)).toEqual(take(seededRandom('slide-a'), 8));
  });

  it('gives a different sequence for a different seed', () => {
    expect(take(seededRandom('slide-a'), 8)).not.toEqual(take(seededRandom('slide-b'), 8));
  });

  it('returns values from 0 up to but not including 1', () => {
    const values = take(seededRandom('range'), 10_000);
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThan(1);
  });
});

describe('pixelNoise', () => {
  const grid = (noise: (x: number, y: number) => number): number[] => Array.from({ length: 64 }, (_, i) => noise(i % 8, Math.floor(i / 8)));

  it('gives the same value for the same seed and pixel', () => {
    expect(grid(pixelNoise('strip'))).toEqual(grid(pixelNoise('strip')));
  });

  it('does not depend on the order pixels are asked for', () => {
    const noise = pixelNoise('strip');
    const later = noise(5, 3);
    expect(pixelNoise('strip')(5, 3)).toBe(later);
  });

  it('gives different values for a different seed', () => {
    expect(grid(pixelNoise('strip-a'))).not.toEqual(grid(pixelNoise('strip-b')));
  });

  it('returns values from 0 up to but not including 1 that vary from pixel to pixel', () => {
    const noise = pixelNoise('range');
    const values = Array.from({ length: 10_000 }, (_, i) => noise(i % 100, Math.floor(i / 100)));
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThan(1);
    expect(new Set(values).size).toBeGreaterThan(9_900);
  });
});
