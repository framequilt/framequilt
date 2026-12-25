import type { Point } from '../../shared/model/types';
import type { Rect } from './geometry';
import { seededRandom } from './random';

/** A cubic Bézier piece: two control points, then the end point. */
export type Segment = [Point, Point, Point];

// Height of an arrow's shaft as a share of the box height.
const shaftShare = 0.42;
const blobLobes = 6;

// Stretches the points so their bounds fill the box on both axes.
const fitPoints = (points: readonly Point[], box: Rect): Point[] => {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const sx = box.width / (Math.max(...xs) - left || 1);
  const sy = box.height / (Math.max(...ys) - top || 1);
  return points.map((point) => ({ x: box.x + (point.x - left) * sx, y: box.y + (point.y - top) * sy }));
};

// Points round a unit circle, the first straight up, each at its own distance from the centre.
const radial = (count: number, reach: (index: number) => number): Point[] =>
  Array.from({ length: count }, (_, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / count;
    return { x: Math.cos(angle) * reach(index), y: Math.sin(angle) * reach(index) };
  });

export const starOutline = (box: Rect, points: number, innerRatio: number): Point[] =>
  fitPoints(radial(points * 2, (index) => (index % 2 === 0 ? 1 : innerRatio)), box);

export const burstOutline = (box: Rect, points: number, depth: number): Point[] =>
  fitPoints(radial(points * 2, (index) => (index % 2 === 0 ? 1 : 1 - depth)), box);

/** A block arrow pointing right; `head` is the head's share of the box width. */
export const arrowOutline = (box: Rect, head: number): Point[] => {
  const { x, y, width, height } = box;
  const neck = x + width * (1 - head);
  const top = y + (height * (1 - shaftShare)) / 2;
  const bottom = y + (height * (1 + shaftShare)) / 2;
  return [
    { x, y: top },
    { x: neck, y: top },
    { x: neck, y },
    { x: x + width, y: y + height / 2 },
    { x: neck, y: y + height },
    { x: neck, y: bottom },
    { x, y: bottom },
  ];
};

/** A smooth closed outline whose lobes come from the seed alone; every control point lies in the box, so the curve does too. */
export const blobOutline = (box: Rect, seed: number): { start: Point; segments: Segment[] } => {
  const random = seededRandom(`blob:${String(seed)}`);
  const corners = Array.from({ length: blobLobes }, (_, index) => {
    const angle = ((index + (random() - 0.5) * 0.6) * Math.PI * 2) / blobLobes;
    const reach = 0.64 + random() * 0.36;
    return { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach };
  });
  const at = (index: number): Point => corners[(index + blobLobes) % blobLobes] ?? { x: 0, y: 0 };
  // Catmull-Rom through the corners, written as cubic Bézier pieces.
  const pieces = corners.flatMap((_, index) => {
    const [before, from, to, after] = [at(index - 1), at(index), at(index + 1), at(index + 2)];
    return [{ x: from.x + (to.x - before.x) / 6, y: from.y + (to.y - before.y) / 6 }, { x: to.x - (after.x - from.x) / 6, y: to.y - (after.y - from.y) / 6 }, to];
  });
  const fitted = fitPoints([at(0), ...pieces], box);
  const point = (index: number): Point => fitted[index] ?? { x: box.x, y: box.y };
  return { start: point(0), segments: Array.from({ length: blobLobes }, (_, index): Segment => [point(index * 3 + 1), point(index * 3 + 2), point(index * 3 + 3)]) };
};

/** The hole of a ring: the box inset by `thickness` of the shorter half-side on every side. */
export const ringInner = (box: Rect, thickness: number): Rect => {
  const band = (Math.min(box.width, box.height) / 2) * thickness;
  return { x: box.x + band, y: box.y + band, width: box.width - band * 2, height: box.height - band * 2 };
};

/** The rounding radius at each corner of a closed polygon, shrunk where the rounding would reach past half of a side; never negative, as arcTo throws on that. */
export const cornerRadii = (points: readonly Point[], radius: number): number[] =>
  points.map((point, index) => {
    const before = points[(index - 1 + points.length) % points.length] ?? point;
    const after = points[(index + 1) % points.length] ?? point;
    const a = Math.hypot(before.x - point.x, before.y - point.y);
    const b = Math.hypot(after.x - point.x, after.y - point.y);
    if (a === 0 || b === 0) return 0;
    const cos = ((before.x - point.x) * (after.x - point.x) + (before.y - point.y) * (after.y - point.y)) / (a * b);
    return Math.max(0, Math.min(radius, (Math.min(a, b) / 2) * Math.tan(Math.acos(Math.max(-1, Math.min(1, cos))) / 2)));
  });
