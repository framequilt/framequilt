import { Redo2, Undo2 } from 'lucide-react';
import { useEditorState, useEditorStore } from './editor';
import { useHistoryNames } from './history-names';
import { unavailableWhen } from './unavailable';

export const HistoryControls = () => {
  const store = useEditorStore();
  useEditorState();
  const names = useHistoryNames();
  return (
    <div className="history-controls">
      <button type="button" className="icon-button" aria-label={names.undo} title={names.undo} {...unavailableWhen(!store.canUndo(), store.undo)}>
        <Undo2 size={20} strokeWidth={1.75} />
      </button>
      <button type="button" className="icon-button" aria-label={names.redo} title={names.redo} {...unavailableWhen(!store.canRedo(), store.redo)}>
        <Redo2 size={20} strokeWidth={1.75} />
      </button>
    </div>
  );
};
