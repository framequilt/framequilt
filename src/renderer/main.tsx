import './i18n';
import i18n from 'i18next';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBlankProject } from '../shared/model/blank';
import { App } from './App';
import { createAssetStore } from './asset-store';
import { decodeImage, shrinkImage } from './decode-image';
import { EditorProvider } from './editor';
import { createEditorStore } from './state/store';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

const newId = (): string => crypto.randomUUID();
const assets = createAssetStore(decodeImage, undefined, shrinkImage, window.framequilt.rasteriseSvg, window.framequilt.decodeHeic);
const store = createEditorStore(createBlankProject(i18n.t('project.untitled'), () => new Date(), newId), { newId, assetBytes: assets.fileBytes });
store.subscribe(() => {
  const { present, kept } = store.assetsInUse();
  assets.retain(present, kept);
});

createRoot(root).render(
  <StrictMode>
    <EditorProvider store={store} assets={assets}>
      <App />
    </EditorProvider>
  </StrictMode>,
);
