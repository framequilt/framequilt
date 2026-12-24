import type { Id, Layer } from '../shared/model/types';
import { groupedIds } from './engine/strip';
import { descendantsOf, parentOf } from './state/tree';

/** One visible row of the layer tree; `posInSet` counts from 1 at the top. `expanded` is set for groups only. */
export type TreeRow = { layer: Layer; depth: number; parentId: Id | null; posInSet: number; setSize: number; expanded?: boolean };

/** Where a dragged layer lands: next to `anchor` among the children of `parentId`, or on top of them when `anchor` is null. */
export type TreeDrop = { parentId: Id | null; anchor: Id | null; above: boolean };

const childrenOf = (layers: readonly Layer[], grouped: ReadonlySet<Id>, parentId: Id | null): Layer[] => {
  const parent = parentId === null ? undefined : layers.find((layer) => layer.id === parentId);
  const members = parent?.type === 'group' ? new Set(parent.children) : null;
  return layers.filter((layer) => (members ? members.has(layer.id) && layer.id !== parentId : !grouped.has(layer.id)));
};

/** The rows of the tree in stacking order, top layer first, without the children of the groups in `collapsed`. */
export const treeRows = (layers: readonly Layer[], collapsed: ReadonlySet<Id>): TreeRow[] => {
  const grouped = groupedIds(layers);
  const rows: TreeRow[] = [];
  const seen = new Set<Id>();
  const visit = (parentId: Id | null, depth: number): void => {
    const siblings = childrenOf(layers, grouped, parentId).reverse();
    siblings.forEach((layer, index) => {
      // A broken file could list a group inside itself; each layer shows once.
      if (seen.has(layer.id)) return;
      seen.add(layer.id);
      const group = layer.type === 'group';
      rows.push({ layer, depth, parentId, posInSet: index + 1, setSize: siblings.length, ...(group ? { expanded: !collapsed.has(layer.id) } : {}) });
      if (group && !collapsed.has(layer.id)) visit(layer.id, depth + 1);
    });
  };
  visit(null, 0);
  return rows;
};

/**
 * The drop for a pointer over `row` at `fraction` of its height from the top: the middle half of a group drops into it, the
 * lower quarter of an open group drops on top of its children, and otherwise the drop goes above or below the row.
 * Null when the row is one of the dragged layers or inside one.
 */
export const treeDrop = (layers: readonly Layer[], row: TreeRow, fraction: number, moving: readonly Id[]): TreeDrop | null => {
  const id = row.layer.id;
  if (moving.some((dragged) => dragged === id || descendantsOf(layers, dragged).includes(id))) return null;
  const group = row.layer.type === 'group';
  if (group && (Math.abs(fraction - 0.5) < 0.25 || (fraction >= 0.75 && row.expanded === true))) return { parentId: id, anchor: null, above: true };
  return { parentId: row.parentId, anchor: id, above: fraction < 0.5 };
};

/** The `moveLayer` index for putting `layerId` at `drop`, counted from the bottom among the other children of the drop's parent. */
export const dropIndex = (layers: readonly Layer[], layerId: Id, drop: TreeDrop): number => {
  const siblings = childrenOf(layers, groupedIds(layers), drop.parentId).filter((layer) => layer.id !== layerId);
  const at = siblings.findIndex((layer) => layer.id === drop.anchor);
  return at === -1 ? siblings.length : at + (drop.above ? 1 : 0);
};

export type KeyMove = 'up' | 'down' | 'out' | 'in';

/**
 * Where a keyboard move sends `layerId`, one row at a time through the tree as shown: up and down leave a group at its edge and
 * enter an open group next to the layer; out puts the layer just under its group; in puts it at the bottom of the group just above.
 */
export const keyMove = (layers: readonly Layer[], collapsed: ReadonlySet<Id>, layerId: Id, direction: KeyMove): TreeDrop | null => {
  const rows = treeRows(layers, collapsed);
  const index = rows.findIndex((row) => row.layer.id === layerId);
  const row = rows[index];
  if (!row) return null;
  const parent = rows.find((candidate) => candidate.layer.id === row.parentId);
  const leave = (above: boolean): TreeDrop | null => (parent ? { parentId: parent.parentId, anchor: parent.layer.id, above } : null);
  if (direction === 'out') return leave(false);
  if (direction === 'in') {
    const siblings = childrenOf(layers, groupedIds(layers), row.parentId);
    const target = siblings[siblings.findIndex((layer) => layer.id === layerId) + 1];
    const bottom = target?.type === 'group' ? childrenOf(layers, groupedIds(layers), target.id)[0] : undefined;
    return target && bottom ? { parentId: target.id, anchor: bottom.id, above: false } : null;
  }
  if (direction === 'up') {
    const previous = rows[index - 1];
    if (!previous) return null;
    if (previous.layer.id === row.parentId) return leave(true);
    return previous.depth > row.depth ? { parentId: previous.parentId, anchor: previous.layer.id, above: false } : { parentId: row.parentId, anchor: previous.layer.id, above: true };
  }
  const next = rows.slice(index + 1).find((candidate) => candidate.depth <= row.depth);
  if (!next || next.depth < row.depth) return leave(false);
  return next.expanded === true ? { parentId: next.layer.id, anchor: null, above: true } : { parentId: row.parentId, anchor: next.layer.id, above: false };
};

/** The groups that the layers in `moving` can move into: not one of them, and not inside one of them. */
export const groupChoices = (layers: readonly Layer[], moving: readonly Id[]): Layer[] => {
  const blocked = new Set(moving.flatMap((id) => [id, ...descendantsOf(layers, id)]));
  return layers.filter((layer) => layer.type === 'group' && !blocked.has(layer.id));
};

/** The drop just under the group that holds every layer in `ids`, or null when they do not share one. */
export const outOfGroup = (layers: readonly Layer[], ids: readonly Id[]): TreeDrop | null => {
  const parents = new Set(ids.map((id) => parentOf(layers, id)?.id ?? null));
  const [parentId] = parents;
  if (parents.size !== 1 || parentId === null || parentId === undefined) return null;
  return { parentId: parentOf(layers, parentId)?.id ?? null, anchor: parentId, above: false };
};
