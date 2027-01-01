import { useTranslation } from 'react-i18next';
import type { MessageKey } from '../shared/locales/catalogs';
import { useEditorState, useEditorStore } from './editor';

/** Accessible names of the undo and redo commands, such as "Undo Move", or plain "Undo" when there is nothing to undo. */
export const useHistoryNames = (): { undo: string; redo: string } => {
  const { t } = useTranslation();
  const store = useEditorStore();
  useEditorState();
  // The state layer hands out catalog keys, so its labels are always keys of the catalog.
  const undoLabel = store.undoLabel() as MessageKey | null;
  const redoLabel = store.redoLabel() as MessageKey | null;
  return {
    // The step stands by itself after the verb, as in every menu, so its name keeps its plain form.
    /* eslint-disable no-restricted-syntax */
    undo: undoLabel ? t('history.undoStep', { label: t(undoLabel) }) : t('action.edit.undo'),
    redo: redoLabel ? t('history.redoStep', { label: t(redoLabel) }) : t('action.edit.redo'),
    /* eslint-enable no-restricted-syntax */
  };
};
