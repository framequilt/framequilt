import { useTranslation } from 'react-i18next';
import type en from '../shared/locales/en.json';
import { useEditorState, useEditorStore } from './editor';

type CatalogKey = keyof typeof en;

/** Accessible names of the undo and redo commands, such as "Undo Move", or plain "Undo" when there is nothing to undo. */
export const useHistoryNames = (): { undo: string; redo: string } => {
  const { t } = useTranslation();
  const store = useEditorStore();
  useEditorState();
  // The state layer hands out catalog keys, so its labels are always keys of the catalog.
  const undoLabel = store.undoLabel() as CatalogKey | null;
  const redoLabel = store.redoLabel() as CatalogKey | null;
  return {
    undo: undoLabel ? t('history.undoStep', { label: t(undoLabel) }) : t('action.edit.undo'),
    redo: redoLabel ? t('history.redoStep', { label: t(redoLabel) }) : t('action.edit.redo'),
  };
};
