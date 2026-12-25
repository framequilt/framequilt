import { formatCss, parseColour } from '../../shared/colour';
import type { Point } from '../../shared/model/types';
import { cornerRadii } from './shapes';

export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const noShadow = 'rgba(0, 0, 0, 0)';

export const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** CSS colour for a hex colour with its alpha multiplied by `alpha`; transparent when the hex does not parse. */
export const css = (hex: string, alpha = 1): string => {
  const parsed = parseColour(hex);
  return parsed.ok ? formatCss({ ...parsed.value, a: parsed.value.a * alpha }) : noShadow;
};

// CPU-backed like the provider images, so page and offscreen targets rasterise alike.
export const offscreen = (width: number, height: number): OffscreenCanvasRenderingContext2D => {
  const ctx = new OffscreenCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height))).getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No 2D context for an offscreen canvas');
  return ctx;
};

/** Adds a closed polygon to the path with each corner rounded by arcTo, starting from the middle of the closing side. */
export const tracePolygon = (ctx: Context2D, points: readonly Point[], radius: number): void => {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return;
  const radii = cornerRadii(points, radius);
  ctx.moveTo((first.x + last.x) / 2, (first.y + last.y) / 2);
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length] ?? first;
    ctx.arcTo(point.x, point.y, next.x, next.y, radii[index] ?? 0);
  });
  ctx.closePath();
};
