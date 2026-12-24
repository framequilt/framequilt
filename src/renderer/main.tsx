import './i18n';
import i18n from 'i18next';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBlankProject } from '../shared/model/blank';
import { App } from './App';
import { EditorProvider } from './editor';
import { createEditorStore } from './state/store';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

const newId = (): string => crypto.randomUUID();
const store = createEditorStore(createBlankProject(i18n.t('project.untitled'), () => new Date(), newId), { newId });

createRoot(root).render(
  <StrictMode>
    <EditorProvider store={store}>
      <App />
    </EditorProvider>
  </StrictMode>,
);
