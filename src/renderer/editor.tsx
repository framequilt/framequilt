import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import type { EditorState } from './state/editor';
import type { EditorStore } from './state/store';

const EditorContext = createContext<EditorStore | null>(null);

export const EditorProvider = ({ store, children }: { store: EditorStore; children: ReactNode }) => (
  <EditorContext value={store}>{children}</EditorContext>
);

export const useEditorStore = (): EditorStore => {
  const store = useContext(EditorContext);
  if (!store) throw new Error('useEditorStore needs an EditorProvider');
  return store;
};

/** Every history change also replaces the state object, so undo and redo availability can be read from the store after this. */
export const useEditorState = (): EditorState => {
  const store = useEditorStore();
  return useSyncExternalStore(store.subscribe, store.getState);
};
