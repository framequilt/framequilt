import type { Id, Layer, Shadow } from '../../shared/model/types';
import { placePoint, rotatedBounds, type Rect } from './geometry';

// Canvas blurs a shadow with a Gaussian of sigma blur / 2; four sigma out it is below one level.
const shadowReach = 2;
// Upper bound on how far the tilt projection enlarges a device about its centre (camera at three times the longer side).
const tiltReach = 1.5;

/** The shadow a layer casts: its own; a device casts one only with its frame shadow on, its own or else a soft default. */
export const layerShadow = (layer: Layer): Shadow | undefined => {
  if (layer.type !== 'device') return layer.shadow;
  if (!layer.frameShadow) return undefined;
  return layer.shadow ?? { colour: '#00000059', blur: Math.min(layer.w, layer.h) * 0.06, offsetX: 0, offsetY: layer.h * 0.02 };
};

const grow = (rect: Rect, by: number): Rect => ({ x: rect.x - by, y: rect.y - by, width: rect.width + by * 2, height: rect.height + by * 2 });

const union = (rects: readonly Rect[]): Rect => {
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return { x, y, width: Math.max(...rects.map((rect) => rect.x + rect.width)) - x, height: Math.max(...rects.map((rect) => rect.y + rect.height)) - y };
};

// Box corners mirrored and turned about the centre of a layer's box.
const placedIn = (rect: Rect, layer: Layer): Rect => {
  const corners = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x, y: rect.y + rect.height },
    { x: rect.x + rect.width, y: rect.y + rect.height },
  ].map((corner) => placePoint(corner, layer));
  return union(corners.map((corner) => ({ ...corner, width: 0, height: 0 })));
};

const unrotatedReach = (layer: Layer, box: Rect): Rect => {
  if (layer.type === 'shape' && layer.stroke) return grow(box, layer.stroke.width / 2);
  if (layer.type === 'text' && layer.outline) return grow(box, layer.outline.width);
  if (layer.type === 'device' && layer.style === '3d' && (layer.tilt.x !== 0 || layer.tilt.y !== 0))
    return grow(box, (Math.max(box.width, box.height) * (tiltReach - 1)) / 2);
  return box;
};

/**
 * Design-unit bounds of everything a layer can paint: its rotated box grown by stroke, outline or tilt, its shadow (offsets are not
 * rotated), and for a group the painted bounds of its visible children mirrored and turned with the group.
 */
export const paintedBounds = (layer: Layer, layers: readonly Layer[], open: ReadonlySet<Id> = new Set()): Rect => {
  const box = { x: layer.x, y: layer.y, width: layer.w, height: layer.h };
  let painted = rotatedBounds(unrotatedReach(layer, box), layer.rotation);
  if (layer.type === 'group') {
    const inner = new Set([...open, layer.id]);
    const children = layers.filter((child) => layer.children.includes(child.id) && !inner.has(child.id) && !child.hidden);
    if (children.length > 0) painted = union(children.map((child) => placedIn(paintedBounds(child, layers, inner), layer)));
  }
  const shadow = layerShadow(layer);
  if (!shadow) return painted;
  return grow(union([painted, { ...painted, x: painted.x + shadow.offsetX, y: painted.y + shadow.offsetY }]), shadow.blur * shadowReach);
};
