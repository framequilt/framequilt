import type { Id, Layer, TextLayer } from '../shared/model/types';
import type { RenderWarning } from './engine/render';
import { parseMarkup } from './engine/markup';
import type { TreeRow } from './layer-tree';

/** The text layers of a slide as rows of one flat level, top layer first. */
export const textRows = (layers: readonly Layer[]): TreeRow[] => {
  const texts = layers.filter((layer) => layer.type === 'text').reverse();
  return texts.map((layer, index) => ({ layer, depth: 0, parentId: null, posInSet: index + 1, setSize: texts.length }));
};

/** The first line of the wording in `code` as the engine draws it, or the layer name when that line is blank. */
export const textLabel = (layer: TextLayer, code: string): string => {
  const drawn = parseMarkup(layer.content[code] ?? '').map((run) => run.text).join('');
  return drawn.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? layer.name;
};

/** The text layers bottom first after `id` moves to row `to` of `list` (top first); null when nothing moves. */
export const textOrderAfterMove = (list: readonly Id[], id: Id, to: number): Id[] | null => {
  const from = list.indexOf(id);
  const target = Math.min(Math.max(to, 0), list.length - 1);
  if (from === -1 || from === target) return null;
  const rest = list.filter((candidate) => candidate !== id);
  return [...rest.slice(0, target), id, ...rest.slice(target)].reverse();
};

export const overflowIds = (warnings: readonly RenderWarning[]): Set<Id> =>
  new Set(warnings.flatMap((warning) => (warning.kind === 'text-overflow' && warning.layerId !== undefined ? [warning.layerId] : [])));
