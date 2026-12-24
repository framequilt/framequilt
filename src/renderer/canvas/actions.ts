import type { Layer } from '../../shared/model/types';
import type { Command, ReorderTarget } from '../state/commands';
import type { EditorState } from '../state/editor';
import { parentOf } from '../state/tree';

export type LayerAction = 'duplicate' | 'delete' | 'forward' | 'backward' | 'front' | 'back' | 'group' | 'ungroup' | 'lock' | 'hide';

const reorders: Partial<Record<LayerAction, ReorderTarget>> = { forward: 'forward', backward: 'backward', front: 'front', back: 'back' };

// Each reorder moves one layer; processing order keeps the selection's own stacking: the layer moving furthest goes first.
const topFirst = new Set<LayerAction>(['forward', 'back']);

let actionCount = 0;

const selectedLayers = (state: EditorState): Layer[] => {
  const layers = state.project.slides.find((slide) => slide.id === state.slideId)?.layers ?? [];
  return layers.filter((layer) => state.selection.includes(layer.id));
};

export const canAct = (state: EditorState, action: LayerAction): boolean => {
  const layers = state.project.slides.find((slide) => slide.id === state.slideId)?.layers ?? [];
  const selected = selectedLayers(state);
  if (action === 'group') return selected.length > 1 && new Set(selected.map((layer) => parentOf(layers, layer.id))).size === 1;
  if (action === 'ungroup') return selected.length === 1 && selected[0]?.type === 'group';
  return selected.length > 0;
};

/** The commands for an action on the selection; several commands share one gesture so the action is one undo step. */
export const actionCommands = (state: EditorState, action: LayerAction, groupName: string): Command[] => {
  if (!canAct(state, action)) return [];
  const selected = selectedLayers(state);
  const layerIds = selected.map((layer) => layer.id);
  const to = reorders[action];
  if (to !== undefined) {
    actionCount += 1;
    const gestureId = `action-${String(actionCount)}`;
    const ordered = topFirst.has(action) ? [...layerIds].reverse() : layerIds;
    return ordered.map((layerId) => ({ type: 'reorderLayer', layerId, to, gestureId }));
  }
  switch (action) {
    case 'duplicate':
      return [{ type: 'duplicateLayers', layerIds }];
    case 'delete':
      return [{ type: 'deleteLayers', layerIds }];
    case 'group':
      return [{ type: 'groupLayers', layerIds, name: groupName }];
    case 'ungroup':
      return [{ type: 'ungroupLayer', layerId: layerIds[0] ?? '' }];
    case 'lock':
      return [{ type: 'setLayerProps', layerIds, patch: { locked: !selected.every((layer) => layer.locked) } }];
    default:
      return [{ type: 'setLayerProps', layerIds, patch: { hidden: !selected.every((layer) => layer.hidden) } }];
  }
};
