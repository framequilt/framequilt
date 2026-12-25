import type { Id, Layer, Point } from '../../shared/model/types';
import type { Rect } from '../engine/geometry';
import { groupedIds } from '../engine/strip';
import { ancestorsOf, boundsOfPoints, slideCorners } from '../state/tree';

// Leaves in the order the engine paints them: top-level layers in list order, a group's children in list order inside it.
const paintOrder = (layers: readonly Layer[]): Layer[] => {
  const visit = (layer: Layer, open: ReadonlySet<Id>): Layer[] => {
    if (layer.type !== 'group') return [layer];
    const inner = new Set([...open, layer.id]);
    return layers.filter((child) => layer.children.includes(child.id) && !inner.has(child.id)).flatMap((child) => visit(child, inner));
  };
  const grouped = groupedIds(layers);
  return layers.filter((layer) => !grouped.has(layer.id)).flatMap((layer) => visit(layer, new Set()));
};

const cross = (a: Point, b: Point, point: Point): number => (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);

const contains = (layers: readonly Layer[], layer: Layer, point: Point): boolean => {
  if (layer.w <= 0 || layer.h <= 0) return false;
  const [topLeft, topRight, bottomLeft, bottomRight] = slideCorners(layers, layer);
  if (!topLeft || !topRight || !bottomLeft || !bottomRight) return false;
  const sides = [cross(topLeft, topRight, point), cross(topRight, bottomRight, point), cross(bottomRight, bottomLeft, point), cross(bottomLeft, topLeft, point)];
  return sides.every((side) => side >= 0) || sides.every((side) => side <= 0);
};

const usable = (layer: Layer): boolean => !layer.hidden && !layer.locked;

/** The layer to select for `layer`: itself or the enclosing layer that sits directly in the entered group, or at the top level. */
const pickable = (layers: readonly Layer[], layer: Layer, scope: Id | null): Layer | null => {
  const chain = [layer, ...ancestorsOf(layers, layer.id)];
  const at = scope === null ? -1 : chain.findIndex((candidate) => candidate.id === scope);
  const target = at > 0 ? chain[at - 1] : chain.at(-1);
  if (!target || chain.some((candidate) => candidate.hidden)) return null;
  return chain.slice(0, chain.indexOf(target) + 1).every(usable) ? target : null;
};

/**
 * Top-most visible, unlocked layer under a slide point. A click inside a group picks the group unless the group is entered (`scope`),
 * then it picks the group's direct child; outside the entered group it picks at the top level.
 */
export const hitTest = (layers: readonly Layer[], point: Point, scope: Id | null): Id | null => {
  for (const leaf of paintOrder(layers).reverse()) {
    if (!contains(layers, leaf, point)) continue;
    const target = pickable(layers, leaf, scope);
    if (target) return target.id;
  }
  return null;
};

/** Layers of the entered group, or of the top level, in list order. */
export const scopeLayers = (layers: readonly Layer[], scope: Id | null): Layer[] => {
  const group = scope === null ? undefined : layers.find((layer) => layer.id === scope);
  if (group?.type === 'group') return layers.filter((layer) => group.children.includes(layer.id));
  const grouped = groupedIds(layers);
  return layers.filter((layer) => !grouped.has(layer.id));
};

/** Visible, unlocked layers of the scope whose box on the slide meets the area; a shared edge counts. */
export const marqueeHits = (layers: readonly Layer[], area: Rect, scope: Id | null): Id[] =>
  scopeLayers(layers, scope)
    .filter((layer) => {
      if (!usable(layer)) return false;
      const box = boundsOfPoints(slideCorners(layers, layer));
      return box.x <= area.x + area.width && box.x + box.width >= area.x && box.y <= area.y + area.height && box.y + box.height >= area.y;
    })
    .map((layer) => layer.id);

/** Top-most visible, unlocked device under a slide point, whatever lies above it, so a picture dropped there can become its screenshot. */
export const deviceAt = (layers: readonly Layer[], point: Point): Id | null => {
  for (const leaf of paintOrder(layers).reverse()) {
    if (leaf.type !== 'device' || !contains(layers, leaf, point)) continue;
    const chain = [leaf, ...ancestorsOf(layers, leaf.id)];
    if (chain.every(usable)) return leaf.id;
  }
  return null;
};
