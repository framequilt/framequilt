import { describe, expect, it } from 'vitest';
import { arrowOutline, blobOutline, burstOutline, cornerRadii, ringInner, starOutline } from '../../../../src/renderer/engine/shapes';
import type { Point } from '../../../../src/shared/model/types';

const boxes = [
  { x: 0, y: 0, width: 100, height: 100 },
  { x: -40, y: 25, width: 600, height: 30 },
  { x: 10, y: 10, width: 1, height: 400 },
];
const epsilon = 1e-9;

const bounds = (points: readonly Point[]) => {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return { x: Math.min(...xs), y: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
};

const expectFills = (points: readonly Point[], box: (typeof boxes)[number]): void => {
  const { x, y, right, bottom } = bounds(points);
  expect(x).toBeCloseTo(box.x, 9);
  expect(y).toBeCloseTo(box.y, 9);
  expect(right).toBeCloseTo(box.x + box.width, 9);
  expect(bottom).toBeCloseTo(box.y + box.height, 9);
};

describe('starOutline', () => {
  it.each(boxes)('fills the box %j edge to edge', (box) => {
    expectFills(starOutline(box, 5, 0.45), box);
  });

  it('alternates outer and inner points, two per star point', () => {
    const points = starOutline({ x: -1, y: -1, width: 2, height: 2 }, 4, 0.5);
    expect(points).toHaveLength(8);
    const centre = { x: 0, y: 0 };
    const reach = points.map((point) => Math.hypot(point.x - centre.x, point.y - centre.y));
    expect((reach[1] ?? 0) / (reach[0] ?? 1)).toBeCloseTo(0.5, 9);
  });

  it('points straight up', () => {
    const [tip] = starOutline({ x: 0, y: 0, width: 100, height: 100 }, 5, 0.45);
    expect(tip?.x).toBeCloseTo(50, 9);
    expect(tip?.y).toBeCloseTo(0, 9);
  });
});

describe('burstOutline', () => {
  it.each(boxes)('fills the box %j edge to edge', (box) => {
    expectFills(burstOutline(box, 20, 0.14), box);
  });

  it('has two corners per burst point', () => {
    expect(burstOutline(boxes[0] ?? { x: 0, y: 0, width: 1, height: 1 }, 24, 0.1)).toHaveLength(48);
  });
});

describe('arrowOutline', () => {
  it.each(boxes)('fills the box %j and ends in a tip at the middle of the right side', (box) => {
    const points = arrowOutline(box, 0.4);
    expectFills(points, box);
    expect(points).toContainEqual({ x: box.x + box.width, y: box.y + box.height / 2 });
  });

  it('gives the head the asked share of the width', () => {
    const points = arrowOutline({ x: 0, y: 0, width: 100, height: 50 }, 0.3);
    const neck = points.filter((point) => point.y === 0 || point.y === 50).map((point) => point.x);
    expect(neck).toHaveLength(2);
    for (const x of neck) expect(x).toBeCloseTo(70, 9);
  });
});

describe('blobOutline', () => {
  it.each(boxes)('keeps every point and control point inside the box %j', (box) => {
    const { start, segments } = blobOutline(box, 7);
    const all = [start, ...segments.flat()];
    for (const point of all) {
      expect(point.x).toBeGreaterThanOrEqual(box.x - epsilon);
      expect(point.x).toBeLessThanOrEqual(box.x + box.width + epsilon);
      expect(point.y).toBeGreaterThanOrEqual(box.y - epsilon);
      expect(point.y).toBeLessThanOrEqual(box.y + box.height + epsilon);
    }
    expectFills(all, box);
  });

  it('is the same for the same seed and closes on its start', () => {
    const box = boxes[0] ?? { x: 0, y: 0, width: 1, height: 1 };
    const outline = blobOutline(box, 42);
    expect(blobOutline(box, 42)).toEqual(outline);
    expect(outline.segments.at(-1)?.[2]).toEqual(outline.start);
  });

  it('differs between seeds', () => {
    const box = boxes[0] ?? { x: 0, y: 0, width: 1, height: 1 };
    expect(blobOutline(box, 1)).not.toEqual(blobOutline(box, 2));
  });
});

describe('ringInner', () => {
  it('insets by the same band on every side, as a share of the shorter radius', () => {
    expect(ringInner({ x: 0, y: 0, width: 200, height: 100 }, 0.4)).toEqual({ x: 20, y: 20, width: 160, height: 60 });
  });

  it('closes to a point at full thickness', () => {
    expect(ringInner({ x: 0, y: 0, width: 100, height: 100 }, 1)).toEqual({ x: 50, y: 50, width: 0, height: 0 });
  });
});

describe('cornerRadii', () => {
  it('keeps the asked radius where the sides are long enough', () => {
    const square = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
    for (const radius of cornerRadii(square, 10)) expect(radius).toBeCloseTo(10, 9);
  });

  it('shrinks a radius so its rounding stays within half of each side', () => {
    const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    for (const radius of cornerRadii(square, 50)) expect(radius).toBeCloseTo(5, 9);
  });

  it('never returns a negative radius, even when asked for one', () => {
    const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    expect(cornerRadii(square, -3)).toEqual([0, 0, 0, 0]);
  });
});
