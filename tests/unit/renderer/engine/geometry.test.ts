import { describe, expect, it } from 'vitest';
import { intersectRects, placePoint, placeTurn, rotatedBounds, rotatePoint, unplacePoint, unplaceTurn } from '../../../../src/renderer/engine/geometry';

const closeTo = (actual: Record<string, number>, expected: Record<string, number>): void => {
  for (const [key, value] of Object.entries(expected)) expect(actual[key], key).toBeCloseTo(value, 9);
};

const rect = { x: 10, y: 20, width: 40, height: 20 };

describe('rotatePoint', () => {
  it.each([
    [0, { x: 50, y: 20 }, { x: 50, y: 20 }],
    [90, { x: 50, y: 20 }, { x: 40, y: 50 }],
    [180, { x: 50, y: 20 }, { x: 10, y: 40 }],
    [-90, { x: 50, y: 20 }, { x: 20, y: 10 }],
    [45, { x: 40, y: 30 }, { x: 30 + Math.SQRT1_2 * 10, y: 30 + Math.SQRT1_2 * 10 }],
  ])('turns a point %d degrees clockwise about the centre', (degrees, point, expected) => {
    closeTo(rotatePoint(point, rect, degrees), expected);
  });
});

describe('rotatedBounds', () => {
  it.each([
    [0, rect],
    [90, { x: 20, y: 10, width: 20, height: 40 }],
    [180, rect],
    [45, { x: 30 - 30 * Math.SQRT1_2, y: 30 - 30 * Math.SQRT1_2, width: 60 * Math.SQRT1_2, height: 60 * Math.SQRT1_2 }],
  ])('bounds a rectangle turned %d degrees', (degrees, expected) => {
    closeTo(rotatedBounds(rect, degrees), expected);
  });
});

describe('intersectRects', () => {
  it('returns the shared area of overlapping rectangles', () => {
    expect(intersectRects({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: -5, width: 10, height: 10 })).toEqual({ x: 5, y: 0, width: 5, height: 5 });
  });

  it('returns the inner rectangle when one contains the other', () => {
    expect(intersectRects(rect, { x: 0, y: 0, width: 100, height: 100 })).toEqual(rect);
  });

  it.each([
    ['apart', { x: 60, y: 20, width: 5, height: 5 }],
    ['touching at an edge', { x: 50, y: 20, width: 5, height: 5 }],
  ])('returns null for rectangles %s', (_name, other) => {
    expect(intersectRects(rect, other)).toBeNull();
  });
});

describe('placePoint', () => {
  const box = { x: 10, y: 20, w: 40, h: 20, rotation: 0 };

  it.each([
    [{}, { x: 20, y: 25 }],
    [{ flipX: true }, { x: 40, y: 25 }],
    [{ flipY: true }, { x: 20, y: 35 }],
    [{ flipX: true, flipY: true }, { x: 40, y: 35 }],
  ])('mirrors a point about the centre with %j', (flips, expected) => {
    closeTo(placePoint({ x: 20, y: 25 }, { ...box, ...flips }), expected);
  });

  it('mirrors before it turns', () => {
    closeTo(placePoint({ x: 50, y: 30 }, { ...box, rotation: 90, flipX: true }), { x: 30, y: 10 });
  });

  it.each([{}, { flipX: true }, { flipY: true }, { flipX: true, flipY: true }])('is undone by unplacePoint with %j', (flips) => {
    const placed = { ...box, rotation: 33, ...flips };
    closeTo(unplacePoint(placePoint({ x: 3, y: -7 }, placed), placed), { x: 3, y: -7 });
  });
});

describe('placeTurn', () => {
  it.each([
    [{}, 40],
    [{ flipX: true }, -20],
    [{ flipY: true }, -20],
    [{ flipX: true, flipY: true }, 40],
  ])('reverses an inner turn under one mirror only, with %j', (flips, expected) => {
    expect(placeTurn(30, { x: 0, y: 0, w: 1, h: 1, rotation: 10, ...flips })).toBe(expected);
  });

  it('is undone by unplaceTurn', () => {
    const box = { x: 0, y: 0, w: 1, h: 1, rotation: 10, flipY: true };
    expect(unplaceTurn(placeTurn(30, box), box)).toBe(30);
  });
});
