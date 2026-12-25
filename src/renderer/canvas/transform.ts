import type { Layer, Point } from '../../shared/model/types';
import { placeTurn, rotatePoint, unplacePoint, unplaceTurn, type Rect } from '../engine/geometry';
import { ancestorsOf, slideCorners } from '../state/tree';

/** A box on the slide by its centre, size and clockwise turn in degrees, all in design units. */
export type Frame = { cx: number; cy: number; w: number; h: number; rotation: number };

/** Which side a handle sits on along each axis of the frame: -1 start, 0 middle, 1 end. */
export type Handle = { x: -1 | 0 | 1; y: -1 | 0 | 1 };

export type ResizeOptions = { keepAspect: boolean; fromCentre: boolean };

const minSize = 1;
const origin = (point: Point): Rect => ({ x: point.x, y: point.y, width: 0, height: 0 });

export const layerFrame = (layers: readonly Layer[], layer: Layer): Frame => {
  const corners = slideCorners(layers, layer);
  const cx = corners.reduce((sum, corner) => sum + corner.x, 0) / corners.length;
  const cy = corners.reduce((sum, corner) => sum + corner.y, 0) / corners.length;
  const turn = ancestorsOf(layers, layer.id).reduce((inner, group) => placeTurn(inner, group), layer.rotation);
  return { cx, cy, w: layer.w, h: layer.h, rotation: turn };
};

export const rectFrame = (rect: Rect): Frame => ({ cx: rect.x + rect.width / 2, cy: rect.y + rect.height / 2, w: rect.width, h: rect.height, rotation: 0 });

export const frameRect = (frame: Frame): Rect => ({ x: frame.cx - frame.w / 2, y: frame.cy - frame.h / 2, width: frame.w, height: frame.h });

/** The layer's own box and turn that draw at `frame`: centre and turn go back through each enclosing group's turn and mirror, outermost first. */
export const frameToLayer = (layers: readonly Layer[], layer: Layer, frame: Frame): { x: number; y: number; w: number; h: number; rotation: number } => {
  const ancestors = ancestorsOf(layers, layer.id);
  const centre = ancestors.reduceRight((point, group) => unplacePoint(point, group), { x: frame.cx, y: frame.cy });
  const rotation = ancestors.reduceRight((outer, group) => unplaceTurn(outer, group), frame.rotation);
  return { x: centre.x - frame.w / 2, y: centre.y - frame.h / 2, w: frame.w, h: frame.h, rotation };
};

/** Resizes in the frame's own turned axes so the handle follows `pointer`; the opposite handle, or with `fromCentre` the centre, stays put. */
export const resizeFrame = (frame: Frame, handle: Handle, pointer: Point, { keepAspect, fromCentre }: ResizeOptions): Frame => {
  const centre = { x: frame.cx, y: frame.cy };
  const local = rotatePoint({ x: pointer.x - frame.cx, y: pointer.y - frame.cy }, origin({ x: 0, y: 0 }), -frame.rotation);
  const anchor = fromCentre ? { x: 0, y: 0 } : { x: (-handle.x * frame.w) / 2, y: (-handle.y * frame.h) / 2 };
  const reach = fromCentre ? 2 : 1;
  let w = handle.x === 0 ? frame.w : Math.max(minSize, (local.x - anchor.x) * handle.x * reach);
  let h = handle.y === 0 ? frame.h : Math.max(minSize, (local.y - anchor.y) * handle.y * reach);
  if (keepAspect && frame.w > 0 && frame.h > 0) {
    const scale = Math.max(handle.x === 0 ? 0 : w / frame.w, handle.y === 0 ? 0 : h / frame.h, minSize / frame.w, minSize / frame.h);
    w = frame.w * scale;
    h = frame.h * scale;
  }
  const shift = {
    x: fromCentre || handle.x === 0 ? 0 : anchor.x + (handle.x * w) / 2,
    y: fromCentre || handle.y === 0 ? 0 : anchor.y + (handle.y * h) / 2,
  };
  const moved = rotatePoint(shift, origin({ x: 0, y: 0 }), frame.rotation);
  return { cx: centre.x + moved.x, cy: centre.y + moved.y, w, h, rotation: frame.rotation };
};

/**
 * Places a layer's frame from the old common box of a selection into the new one. A turned layer takes the scale of the axes it lies
 * along, which is exact for a uniform scale and for quarter turns.
 */
export const scaleFrame = (frame: Frame, from: Rect, to: Rect): Frame => {
  const sx = from.width === 0 ? 1 : to.width / from.width;
  const sy = from.height === 0 ? 1 : to.height / from.height;
  const radians = (frame.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    cx: to.x + (frame.cx - from.x) * sx,
    cy: to.y + (frame.cy - from.y) * sy,
    w: frame.w * Math.hypot(sx * cos, sy * sin),
    h: frame.h * Math.hypot(sx * sin, sy * cos),
    rotation: frame.rotation,
  };
};

export const rotateFrame = (frame: Frame, about: Point, degrees: number): Frame => {
  const centre = rotatePoint({ x: frame.cx, y: frame.cy }, origin(about), degrees);
  return { ...frame, cx: centre.x, cy: centre.y, rotation: frame.rotation + degrees };
};

/** Degrees clockwise on screen from the x axis to the line from `centre` to `point`. */
export const angleAt = (centre: Point, point: Point): number => (Math.atan2(point.y - centre.y, point.x - centre.x) * 180) / Math.PI;

export const snapAngle = (degrees: number, step = 15): number => Math.round(degrees / step) * step || 0;

const cursors = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const;

/** The resize cursor whose arrow lies nearest to the handle's direction once the frame is turned. */
export const resizeCursor = (handle: Handle, rotation: number): (typeof cursors)[number] => {
  const degrees = angleAt({ x: 0, y: 0 }, handle) + rotation;
  const index = Math.round((((degrees % 180) + 180) % 180) / 45) % 4;
  return cursors[index] ?? 'ew-resize';
};
