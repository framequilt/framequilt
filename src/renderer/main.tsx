import { applyLanguage } from './i18n';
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

// Main answers within a few milliseconds.
const settingsLimitMs = 1000;

// Before the first draw, as the new project takes its names from the catalog. After a failed or late answer the app starts in English.
try {
  const late = new Promise<null>((resolve) => {
    setTimeout(resolve, settingsLimitMs, null);
  });
  const settings = await Promise.race([window.framequilt.getSettings(), late]);
  if (settings?.ok) applyLanguage(settings.value.language);
} catch (error) {
  console.error('The settings could not be read at the start', error);
}

const newId = (): string => crypto.randomUUID();
const assets = createAssetStore(decodeImage, undefined, shrinkImage, window.framequilt.rasteriseSvg, window.framequilt.decodeHeic);
const names = { language: i18n.t('settings.language.en'), sizeGroup: i18n.t('sizeGroup.phonePortrait'), slide: i18n.t('slide.defaultName', { number: 1 }) };
const store = createEditorStore(createBlankProject(i18n.t('project.untitled'), () => new Date(), newId, names), { newId, assetBytes: assets.fileBytes });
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
