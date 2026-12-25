import type { GroupLayer, Id, Layer, Point } from '../../shared/model/types';
import { placePoint, placeTurn, rotatedBounds, unplacePoint, unplaceTurn, type Placement, type Rect } from '../engine/geometry';

export const boxOf = (layer: Layer): Rect => ({ x: layer.x, y: layer.y, width: layer.w, height: layer.h });

export const boundsOfPoints = (points: readonly Point[]): Rect => {
  const x = Math.min(...points.map((point) => point.x));
  const y = Math.min(...points.map((point) => point.y));
  return { x, y, width: Math.max(...points.map((point) => point.x)) - x, height: Math.max(...points.map((point) => point.y)) - y };
};

/** Maps degrees into (-180, 180], well inside the schema range of plus or minus 360. */
export const normaliseRotation = (degrees: number): number => {
  const turned = ((((degrees % 360) + 540) % 360) - 180) || 0;
  return turned === -180 ? 180 : turned;
};

export const translate = <L extends Layer>(layer: L, dx: number, dy: number): L => ({ ...layer, x: layer.x + dx, y: layer.y + dy });

export const parentOf = (layers: readonly Layer[], id: Id): GroupLayer | undefined =>
  layers.find((candidate): candidate is GroupLayer => candidate.type === 'group' && candidate.id !== id && candidate.children.includes(id));

/** Nearest group first. */
export const ancestorsOf = (layers: readonly Layer[], id: Id): GroupLayer[] => {
  const found: GroupLayer[] = [];
  for (let parent = parentOf(layers, id); parent && !found.includes(parent); parent = parentOf(layers, parent.id)) found.push(parent);
  return found;
};

export const descendantsOf = (layers: readonly Layer[], id: Id): Id[] => {
  const found = new Set<Id>();
  const open = [id];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const current = layers.find((candidate) => candidate.id === next);
    if (current?.type !== 'group') continue;
    for (const child of current.children) {
      if (child === id || found.has(child)) continue;
      found.add(child);
      open.push(child);
    }
  }
  return [...found];
};

/** The listed layers that no other listed layer encloses, in slide order. */
export const rootsOf = (layers: readonly Layer[], ids: readonly Id[]): Id[] => {
  const wanted = new Set(ids);
  return layers.filter((layer) => wanted.has(layer.id) && !ancestorsOf(layers, layer.id).some((group) => wanted.has(group.id))).map((layer) => layer.id);
};

/** A layer's corners on the slide: the engine mirrors and turns a group's children with the group about the group's centre. */
export const slideCorners = (layers: readonly Layer[], layer: Layer): Point[] => {
  const ancestors = ancestorsOf(layers, layer.id);
  return [
    { x: layer.x, y: layer.y },
    { x: layer.x + layer.w, y: layer.y },
    { x: layer.x, y: layer.y + layer.h },
    { x: layer.x + layer.w, y: layer.y + layer.h },
  ].map((corner) => ancestors.reduce((point, group) => placePoint(point, group), placePoint(corner, layer)));
};

/** Turns a vector on the slide into the frame the layer's own coordinates live in. */
export const frameVector = (layers: readonly Layer[], id: Id, vector: Point): Point =>
  ancestorsOf(layers, id).reduceRight((inner, group) => unplacePoint(inner, { ...group, x: 0, y: 0, w: 0, h: 0 }), vector);

const flipsWith = (layer: Layer, group: Placement): Pick<Layer, 'flipX' | 'flipY'> =>
  group.flipX || group.flipY ? { flipX: Boolean(layer.flipX) !== Boolean(group.flipX), flipY: Boolean(layer.flipY) !== Boolean(group.flipY) } : {};

/** The layer's own flips and turn once `group` no longer mirrors and turns it. */
export const leaveGroup = <L extends Layer>(layer: L, group: Placement): L => ({ ...layer, rotation: normaliseRotation(placeTurn(layer.rotation, group)), ...flipsWith(layer, group) });

/** The layer's own flips and turn once `group` mirrors and turns it, so it looks as before. */
export const enterGroup = <L extends Layer>(layer: L, group: Placement): L => ({ ...layer, rotation: normaliseRotation(unplaceTurn(layer.rotation, group)), ...flipsWith(layer, group) });

/** Rewrites a child and what it holds so they draw in the same place once the group no longer encloses them. */
export const liftOut = (layers: readonly Layer[], childId: Id, group: GroupLayer): Map<Id, Layer> => {
  const lifted = new Map<Id, Layer>();
  const child = layers.find((candidate) => candidate.id === childId);
  if (!child) return lifted;
  const centre = { x: child.x + child.w / 2, y: child.y + child.h / 2 };
  const moved = placePoint(centre, group);
  const dx = moved.x - centre.x;
  const dy = moved.y - centre.y;
  lifted.set(child.id, leaveGroup(translate(child, dx, dy), group));
  // Descendants live in the child's frame, which only shifts with the child's centre.
  const inside = new Set(descendantsOf(layers, childId));
  for (const layer of layers) if (inside.has(layer.id)) lifted.set(layer.id, translate(layer, dx, dy));
  return lifted;
};

/** The listed layers with what they hold, in slide order, each lifted out of its enclosing groups so it keeps its place on the slide. */
export const subtreesOnSlide = (layers: readonly Layer[], ids: readonly Id[]): Layer[] =>
  rootsOf(layers, ids).flatMap((root) => {
    const inside = new Set([root, ...descendantsOf(layers, root)]);
    let subtree = layers.filter((layer) => inside.has(layer.id));
    for (const group of ancestorsOf(layers, root)) {
      const lifted = liftOut(subtree, root, group);
      subtree = subtree.map((layer) => lifted.get(layer.id) ?? layer);
    }
    return subtree;
  });

/** Gives every layer a new id and points group children at the new ids. */
export const remapIds = (layers: readonly Layer[], newId: () => Id): Layer[] => {
  const ids = new Map(layers.map((layer) => [layer.id, newId()]));
  return layers.map((layer) => {
    const id = ids.get(layer.id) ?? layer.id;
    return layer.type === 'group' ? { ...layer, id, children: layer.children.map((child) => ids.get(child) ?? child) } : { ...layer, id };
  });
};

/** Removes ids that are gone from group children, then groups left empty, until nothing changes. */
export const pruneGroups = (layers: readonly Layer[]): Layer[] => {
  const present = new Set(layers.map((layer) => layer.id));
  const next = layers.flatMap((layer): Layer[] => {
    if (layer.type !== 'group') return [layer];
    const children = layer.children.filter((child) => present.has(child));
    if (children.length === layer.children.length) return [layer];
    return children.length === 0 ? [] : [{ ...layer, children }];
  });
  return next.every((layer, index) => layer === layers[index]) && next.length === layers.length ? next : pruneGroups(next);
};

const sameBox = (a: Layer, b: Layer): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.rotation === b.rotation;

/**
 * Fits each group whose children changed while the group itself did not, innermost first. The box becomes the children's bounds, and
 * children and box shift so the new centre lands where the old rotation put it: every child keeps its place on the slide.
 */
export const refitGroups = (before: readonly Layer[], after: readonly Layer[]): Layer[] => {
  const old = new Map(before.map((layer) => [layer.id, layer]));
  const depth = (id: Id): number => ancestorsOf(after, id).length;
  const groups = after.filter((layer): layer is GroupLayer => layer.type === 'group').sort((a, b) => depth(b.id) - depth(a.id));
  let current = [...after];
  for (const { id } of groups) {
    const group = current.find((layer): layer is GroupLayer => layer.id === id && layer.type === 'group');
    const previous = old.get(id);
    if (!group || previous?.type !== 'group' || !sameBox(group, previous)) continue;
    const children = current.filter((layer) => group.children.includes(layer.id));
    const changed = previous.children.join() !== group.children.join() || children.some((child) => {
      const was = old.get(child.id);
      return !was || !sameBox(was, child);
    });
    if (!changed || children.length === 0) continue;
    const bounds = boundsOfPoints(children.flatMap((child) => {
      const box = rotatedBounds(boxOf(child), child.rotation);
      return [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y + box.height }];
    }));
    const centre = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const landed = placePoint(centre, group);
    const dx = landed.x - centre.x;
    const dy = landed.y - centre.y;
    const fitted = { ...group, x: bounds.x + dx, y: bounds.y + dy, w: bounds.width, h: bounds.height };
    if (sameBox(fitted, group) && dx === 0 && dy === 0) continue;
    const inside = new Set(descendantsOf(current, id));
    current = current.map((layer) => (layer === group ? fitted : inside.has(layer.id) && (dx !== 0 || dy !== 0) ? translate(layer, dx, dy) : layer));
  }
  return current;
};
