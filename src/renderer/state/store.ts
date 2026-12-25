import type { AssetHash, Project } from '../../shared/model/types';
import type { Command } from './commands';
import type { EditorDeps, EditorState } from './editor';
import * as history from './history';

/** Shaped for React's useSyncExternalStore: getState returns the same object until something changes. */
export type EditorStore = {
  getState: () => EditorState;
  dispatch: (command: Command) => void;
  undo: () => void;
  redo: () => void;
  cancelGesture: (gestureId: string) => void;
  markSaved: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  undoLabel: () => string | null;
  redoLabel: () => string | null;
  /** The images of the present project, and those only undo or redo can bring back. */
  assetsInUse: () => { present: Set<AssetHash>; kept: Set<AssetHash> };
  subscribe: (listener: () => void) => () => void;
};

export const createEditorStore = (initialProject: Project, deps: EditorDeps): EditorStore => {
  let session = history.createSession(initialProject);
  const listeners = new Set<() => void>();
  const update = (next: history.Session): void => {
    if (next === session) return;
    session = next;
    for (const listener of [...listeners]) listener();
  };
  return {
    getState: () => session.state,
    dispatch: (command) => { update(history.dispatch(session, command, deps)); },
    undo: () => { update(history.undo(session)); },
    redo: () => { update(history.redo(session)); },
    cancelGesture: (gestureId) => { update(history.cancelGesture(session, gestureId)); },
    markSaved: () => { update(history.markSaved(session)); },
    canUndo: () => history.canUndo(session),
    canRedo: () => history.canRedo(session),
    undoLabel: () => history.undoLabel(session),
    redoLabel: () => history.redoLabel(session),
    assetsInUse: () => history.assetsInUse(session),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};
