import type { TFunction } from 'i18next';
import { useEffect, useSyncExternalStore } from 'react';
import type { SavedElement, SavedElements } from '../shared/ipc';
import type { Id, Layer } from '../shared/model/types';
import { announce, notify } from './announce';
import type { MenuItem } from './canvas/ContextMenu';
import { clipOf } from './clipboard';
import type { EditorState } from './state/editor';
import type { EditorStore } from './state/store';

// The list main last gave, null until its first answer. Here and not in the tab, because a layer is also saved from other places.
let current: SavedElements | null = null;
const listeners = new Set<() => void>();
// Removals main has not answered yet. An answer to an earlier call still lists these elements; shown, they would take the focus and then drop it.
const removing = new Set<Id>();
const show = (next: SavedElements): void => {
  current = 'elements' in next ? { ...next, elements: next.elements.filter(({ id }) => !removing.has(id)) } : next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const load = async (): Promise<void> => {
  const result = await window.framequilt.listElements();
  show(result.ok ? result.value : { unreadable: true });
};

export const useSavedElements = (): SavedElements | null => {
  useEffect(() => {
    void load();
  }, []);
  return useSyncExternalStore(subscribe, () => current);
};

const isSavable = (layer: Layer | undefined): layer is SavedElement => layer?.type === 'badge' || layer?.type === 'shape' || layer?.type === 'element';

/** Catalog key of the reason why the selection cannot be saved, or null when it can. */
export const saveProblem = ({ project, slideId, selection }: EditorState) => {
  const [only, ...more] = (project.slides.find((slide) => slide.id === slideId)?.layers ?? []).filter((layer) => selection.includes(layer.id));
  if (!only) return 'section.elements.save.none';
  if (more.length > 0) return 'section.elements.save.many';
  return isSavable(only) ? null : 'section.elements.save.kind';
};

/** Keeps a copy of the selected layer, as it stands on the slide, for every project; a copy is always unlocked and visible. */
export const saveElement = async (store: EditorStore, t: TFunction): Promise<void> => {
  const [layer] = clipOf(store.getState());
  if (saveProblem(store.getState()) !== null || !isSavable(layer)) return;
  const result = await window.framequilt.saveElement({ ...layer, locked: false, hidden: false });
  if (!result.ok) {
    notify(t('section.elements.save.failed', { name: layer.name }));
    return;
  }
  if ('refused' in result.value) {
    notify(t(`section.elements.save.${result.value.refused}`));
    return;
  }
  show(result.value);
  notify('unreadable' in result.value ? t('section.elements.save.unreadable') : t('announce.elementSaved', { name: layer.name }));
};

/** The action as an item of a layer's menu. */
export const saveMenuItem = (state: EditorState, t: TFunction): MenuItem => {
  const problem = saveProblem(state);
  return { id: 'saveElement', label: t('section.elements.save'), ...(problem === null ? {} : { disabled: true, reason: t(problem) }) };
};

/** Takes the element off the list at once; when main cannot remove it, the list is read again. */
export const removeElement = ({ id, name }: SavedElement, t: TFunction): void => {
  removing.add(id);
  if (current) show(current);
  const answer = window.framequilt.removeElement({ id }).catch(() => null);
  void answer.then((result) => {
    removing.delete(id);
    if (result?.ok && 'elements' in result.value) {
      show(result.value);
      announce(t('announce.elementRemoved', { name }));
      return;
    }
    notify(t('section.elements.removeFailed', { name }));
    void load();
  });
};
