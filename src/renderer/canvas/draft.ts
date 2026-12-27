import type { Draft } from '../engine/device';

const listeners = new Set<(draft: Draft | undefined) => void>();

/** Tells the preview that a drag which changes devices starts, and with `undefined` that it ended, so it may draw faster, softer pictures meanwhile. */
export const setDraft = (draft: Draft | undefined): void => {
  for (const listener of listeners) listener(draft);
};

export const listenToDraft = (listener: (draft: Draft | undefined) => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
