import { describe, expect, it } from 'vitest';
import { projectTilt, tiltCells, tiltGrid, type Affine } from '../../../../src/renderer/engine/tilt';
import type { Point } from '../../../../src/shared/model/types';

const apply = ([a, b, c, d, e, f]: Affine, { x, y }: Point): Point => ({ x: a * x + c * y + e, y: b * x + d * y + f });
const distance = (p: Point, q: Point): number => Math.hypot(p.x - q.x, p.y - q.y);

// From a device a few dozen pixels wide in a small preview up to one filling the largest registry size.
const sizes = [
  { width: 40, height: 80 },
  { width: 160, height: 330 },
  { width: 900, height: 1870 },
  { width: 2400, height: 1800 },
  { width: 2800, height: 5800 },
];
const tilts = [
  { x: 35, y: 0 },
  { x: 0, y: -35 },
  { x: 35, y: 35 },
  { x: -35, y: 20 },
];

describe('projectTilt', () => {
  it('leaves every point in place with no tilt', () => {
    const project = projectTilt({ width: 300, height: 600 }, { x: 0, y: 0 });
    for (const point of [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 120, y: 444 }]) {
      expect(project(point).x).toBeCloseTo(point.x, 9);
      expect(project(point).y).toBeCloseTo(point.y, 9);
    }
  });

  it('keeps the centre fixed', () => {
    expect(projectTilt({ width: 300, height: 600 }, { x: 30, y: -20 })({ x: 150, y: 300 })).toEqual({ x: 150, y: 300 });
  });

  it('narrows the top edge when tilt x is positive and the right edge when tilt y is positive', () => {
    const size = { width: 300, height: 600 };
    const top = projectTilt(size, { x: 20, y: 0 });
    expect(top({ x: 300, y: 0 }).x - top({ x: 0, y: 0 }).x).toBeLessThan(top({ x: 300, y: 600 }).x - top({ x: 0, y: 600 }).x);
    const right = projectTilt(size, { x: 0, y: 20 });
    expect(right({ x: 300, y: 600 }).y - right({ x: 300, y: 0 }).y).toBeLessThan(right({ x: 0, y: 600 }).y - right({ x: 0, y: 0 }).y);
  });
  it('shows a point behind the face past the edge turned toward the viewer, and behind the face with no tilt', () => {
    const size = { width: 300, height: 600 };
    const turned = projectTilt(size, { x: 0, y: 20 });
    expect(turned({ x: 0, y: 300 }, 30).x).toBeLessThan(turned({ x: 0, y: 300 }).x);
    const tipped = projectTilt(size, { x: 20, y: 0 });
    expect(tipped({ x: 150, y: 600 }, 30).y).toBeGreaterThan(tipped({ x: 150, y: 600 }).y);
    const flat = projectTilt(size, { x: 0, y: 0 });
    expect(flat({ x: 0, y: 0 }, 30).x).toBeGreaterThan(0);
    expect(flat({ x: 0, y: 0 }, 30).y).toBeGreaterThan(0);
  });
});

describe('tiltGrid', () => {
  it('depends only on the size', () => {
    expect(tiltGrid({ width: 900, height: 1870 })).toEqual(tiltGrid({ width: 900, height: 1870 }));
  });

  it('uses more cells for a larger size', () => {
    const small = tiltGrid({ width: 400, height: 800 });
    const large = tiltGrid({ width: 1600, height: 3200 });
    expect(large.columns).toBeGreaterThan(small.columns);
    expect(large.rows).toBeGreaterThan(small.rows);
  });
});

describe('tiltCells', () => {
  it.each(sizes.flatMap((size) => tilts.map((tilt) => [`${String(size.width)}x${String(size.height)} at ${String(tilt.x)}, ${String(tilt.y)}`, size, tilt] as const)))(
    'places every cell corner within a quarter pixel of the true projection for %s',
    (_name, size, tilt) => {
      const project = projectTilt(size, tilt);
      const cells = tiltCells(size, tilt);
      const { columns, rows } = tiltGrid(size);
      expect(cells).toHaveLength(columns * rows);
      let worst = 0;
      for (const { source, transform } of cells) {
        for (const corner of [
          { x: source.x, y: source.y },
          { x: source.x + source.width, y: source.y },
          { x: source.x, y: source.y + source.height },
          { x: source.x + source.width, y: source.y + source.height },
        ])
          worst = Math.max(worst, distance(apply(transform, corner), project(corner)));
      }
      expect(worst).toBeLessThan(0.25);
    },
  );

  it('places cells held behind the front where the projection puts that depth', () => {
    const size = { width: 300, height: 600 };
    const tilt = { x: 12, y: -24 };
    const project = projectTilt(size, tilt);
    for (const { source, transform } of tiltCells(size, tilt, 40)) expect(distance(apply(transform, source), project(source, 40))).toBeLessThan(0.25);
  });

  it('gives neighbouring cells the same corners, so no pixel lies between them or in both', () => {
    const size = { width: 333, height: 701 };
    const cells = tiltCells(size, { x: 14, y: -27 });
    const { columns } = tiltGrid(size);
    cells.forEach(({ corners: [, topRight, bottomRight, bottomLeft] }, i) => {
      const [topLeftOfRight, , , bottomLeftOfRight] = cells[i + 1]?.corners ?? [];
      if ((i + 1) % columns !== 0) expect([topLeftOfRight, bottomLeftOfRight]).toEqual([topRight, bottomRight]);
      const below = cells[i + columns]?.corners;
      if (below) expect([below[0], below[1]]).toEqual([bottomLeft, bottomRight]);
    });
  });

  it('tiles the source exactly', () => {
    const size = { width: 333, height: 701 };
    const area = tiltCells(size, { x: 10, y: 10 }).reduce((sum, { source }) => sum + source.width * source.height, 0);
    expect(area).toBeCloseTo(size.width * size.height, 6);
  });
});
