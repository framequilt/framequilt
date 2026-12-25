import type { Point } from '../../shared/model/types';

export type Rect = { x: number; y: number; width: number; height: number };

/** Degrees are clockwise on screen, where y grows downwards. */
export const rotatePoint = (point: Point, rect: Rect, degrees: number): Point => {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const dx = point.x - cx;
  const dy = point.y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
};

export const rotatedBounds = (rect: Rect, degrees: number): Rect => {
  const corners = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x, y: rect.y + rect.height },
    { x: rect.x + rect.width, y: rect.y + rect.height },
  ].map((corner) => rotatePoint(corner, rect, degrees));
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
};

/** Returns null when the rectangles share no area; touching edges share none. */
export const intersectRects = (a: Rect, b: Rect): Rect | null => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
};

/** A layer's box, clockwise turn and mirroring: the engine mirrors about the centre first, then turns. */
export type Placement = { x: number; y: number; w: number; h: number; rotation: number; flipX?: boolean; flipY?: boolean };

const boxRect = (box: Placement): Rect => ({ x: box.x, y: box.y, width: box.w, height: box.h });

const mirror = (point: Point, box: Placement): Point => ({
  x: box.flipX ? 2 * box.x + box.w - point.x : point.x,
  y: box.flipY ? 2 * box.y + box.h - point.y : point.y,
});

/** True when exactly one axis is mirrored, which reverses the sense of every turn inside the box. */
export const mirrors = (box: Placement): boolean => Boolean(box.flipX) !== Boolean(box.flipY);

/** Where a point of the box's own frame lands once the box is mirrored and turned. */
export const placePoint = (point: Point, box: Placement): Point => rotatePoint(mirror(point, box), boxRect(box), box.rotation);

export const unplacePoint = (point: Point, box: Placement): Point => mirror(rotatePoint(point, boxRect(box), -box.rotation), box);

/** The turn on the outside of something turned `degrees` inside the box. */
export const placeTurn = (degrees: number, box: Placement): number => (mirrors(box) ? -degrees : degrees) + box.rotation;

export const unplaceTurn = (degrees: number, box: Placement): number => (mirrors(box) ? box.rotation - degrees : degrees - box.rotation);
