import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import type { AssetStore } from './asset-store';
import type { EditorState } from './state/editor';
import type { EditorStore } from './state/store';

const EditorContext = createContext<EditorStore | null>(null);
const AssetContext = createContext<AssetStore<ImageBitmap> | null>(null);

type EditorProviderProps = { store: EditorStore; assets: AssetStore<ImageBitmap>; children: ReactNode };

export const EditorProvider = ({ store, assets, children }: EditorProviderProps) => (
  <EditorContext value={store}>
    <AssetContext value={assets}>{children}</AssetContext>
  </EditorContext>
);

/** The images of the open project; a project command refers to an image by the hash this store gave it. */
export const useAssetStore = (): AssetStore<ImageBitmap> => {
  const assets = useContext(AssetContext);
  if (!assets) throw new Error('useAssetStore needs an EditorProvider');
  return assets;
};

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
