import { describe, expect, it } from 'vitest';
import { seededRandom } from '../../../../src/renderer/engine/random';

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
