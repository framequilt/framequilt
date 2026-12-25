import type { Point } from '../../shared/model/types';
import type { SizeSpec } from '../../shared/model/sizes';
import { intersectRects, type Rect } from './geometry';

export type Size = { width: number; height: number };
export type Insets = SizeSpec['safeArea'];
/** Maps design units to target pixels: target = design * scale + (x, y). */
export type Transform = { scale: number; x: number; y: number };

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** Scales to cover the target and centres the focal point (0 to 1 per axis) as far as the crop allows. */
export const backgroundTransform = (design: Size, target: Size, focal: Point): Transform => {
  const scale = Math.max(target.width / design.width, target.height / design.height);
  return {
    scale,
    x: clamp(target.width / 2 - focal.x * design.width * scale, target.width - design.width * scale, 0),
    y: clamp(target.height / 2 - focal.y * design.height * scale, target.height - design.height * scale, 0),
  };
};

// Moves the least distance into [start, end]; an axis that cannot fit stays centred.
const fitAxis = (centred: number, length: number, start: number, end: number): number =>
  length <= end - start ? clamp(centred, start, end - length) : centred;

export const contentTransform = (design: Size, target: Size, safeArea: Insets): Transform => {
  const scale = Math.min(target.width / design.width, target.height / design.height);
  const width = design.width * scale;
  const height = design.height * scale;
  return {
    scale,
    x: fitAxis((target.width - width) / 2, width, safeArea.left, target.width - safeArea.right),
    y: fitAxis((target.height - height) / 2, height, safeArea.top, target.height - safeArea.bottom),
  };
};

/**
 * Source rectangle of one slide in strip design units, where the strip is `count` design widths wide.
 * `left` and `right` are the slice edges in strip target pixels, rounded so neighbours share one edge.
 */
export const panoramaSlice = (index: number, count: number, design: Size, target: Size, focal: Point): { source: Rect; left: number; right: number } => {
  const { scale, x, y } = backgroundTransform(
    { width: design.width * count, height: design.height },
    { width: target.width * count, height: target.height },
    focal,
  );
  const left = Math.round(index * target.width);
  const right = Math.round((index + 1) * target.width);
  return {
    source: { x: (left - x) / scale, y: (0 - y) / scale, width: (right - left) / scale, height: target.height / scale },
    left,
    right,
  };
};

/** X shift, in design units, to draw a layer owned by slide `homeIndex` on slide `slideIndex`. */
export const spanOffset = (homeIndex: number, slideIndex: number, designWidth: number): number => (homeIndex - slideIndex) * designWidth;

/** Registry insets scaled per axis to a target of another pixel size; zero without a registry size. */
export const safeAreaFor = (spec: SizeSpec | undefined, target: Size): Insets => {
  if (!spec) return { top: 0, right: 0, bottom: 0, left: 0 };
  const sx = target.width / spec.width;
  const sy = target.height / spec.height;
  const { top, right, bottom, left } = spec.safeArea;
  return { top: top * sy, right: right * sx, bottom: bottom * sy, left: left * sx };
};

/** The image's rectangle when fitted into the box, zoomed by `scale` about the box centre and moved by `offset`; never changes its aspect. */
export const fitRect = (image: Size, box: Rect, fit: 'cover' | 'contain', offset: Point, scale: number): Rect => {
  const fitted = (fit === 'cover' ? Math.max : Math.min)(box.width / image.width, box.height / image.height) * scale;
  const width = image.width * fitted;
  const height = image.height * fitted;
  return { x: box.x + (box.width - width) / 2 + offset.x, y: box.y + (box.height - height) / 2 + offset.y, width, height };
};

/** The part of an image placed at `placed` that falls inside the box, as image pixels and the box area they cover; null when none does. */
export const cropToBox = (image: Size, placed: Rect, box: Rect): { source: Rect; target: Rect } | null => {
  const target = intersectRects(placed, box);
  if (!target) return null;
  const sx = image.width / placed.width;
  const sy = image.height / placed.height;
  return { source: { x: (target.x - placed.x) * sx, y: (target.y - placed.y) * sy, width: target.width * sx, height: target.height * sy }, target };
};
