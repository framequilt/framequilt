import type { TFunction } from 'i18next';
import { actionCommands, type LayerAction } from './canvas/actions';
import { announce } from './announce';
import { treeRows } from './layer-tree';
import type { EditorState } from './state/editor';
import type { EditorStore } from './state/store';
import { rootsOf } from './state/tree';

const reorders = new Set<LayerAction>(['forward', 'backward', 'front', 'back']);

const layersOf = (state: EditorState) => state.project.slides.find((slide) => slide.id === state.slideId)?.layers ?? [];

/** Where a layer now sits among its siblings, top first, for an announcement. */
export const announcePosition = (state: EditorState, layerId: string, t: TFunction): void => {
  const row = treeRows(layersOf(state), new Set()).find((candidate) => candidate.layer.id === layerId);
  if (row) announce(t('announce.layerMoved', { name: row.layer.name, position: row.posInSet, total: row.setSize }));
};

/** Runs a layer action on the selection as one undo step, and announces a delete or a change of order. */
export const runLayerAction = (store: EditorStore, action: LayerAction, t: TFunction): void => {
  const before = store.getState();
  const roots = rootsOf(layersOf(before), before.selection);
  for (const command of actionCommands(before, action, t('layer.groupName'))) store.dispatch(command);
  const after = store.getState();
  if (after.project === before.project) return;
  if (action === 'delete') {
    const gone = roots.filter((id) => !layersOf(after).some((layer) => layer.id === id));
    const name = layersOf(before).find((layer) => layer.id === gone[0])?.name ?? '';
    announce(t('announce.layersDeleted', { count: gone.length, name }));
  } else if (reorders.has(action)) {
    const [only] = roots;
    if (roots.length === 1 && only !== undefined) announcePosition(after, only, t);
    else announce(t('announce.layersMoved', { count: roots.length }));
  }
};
