import { useSyncExternalStore } from 'react';
import type { Id } from '../../shared/model/types';
import type { RenderWarning } from '../engine/render';

const none: readonly RenderWarning[] = [];
const lists = new Map<Id, readonly RenderWarning[]>();
const listeners = new Set<() => void>();

const same = (a: readonly RenderWarning[], b: readonly RenderWarning[]): boolean =>
  a.length === b.length && a.every((warning, index) => warning.kind === b.at(index)?.kind && warning.layerId === b.at(index)?.layerId);

/** Keeps the warnings of each slide's last preview draw; a draw with the same warnings as before notifies no one. */
export const publishWarnings = (slideId: Id, warnings: readonly RenderWarning[]): void => {
  if (same(lists.get(slideId) ?? none, warnings)) return;
  lists.set(slideId, warnings);
  for (const listener of [...listeners]) listener();
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The warnings of the slide's last preview draw, the same ones the export of that slide reports. */
export const useSlideWarnings = (slideId: Id): readonly RenderWarning[] => useSyncExternalStore(subscribe, () => lists.get(slideId) ?? none);
