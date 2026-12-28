import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { pageShortcut } from '../shared/menu';
import { useEditorStore } from './editor';

const isMac = navigator.userAgent.includes('Macintosh');

/** Undo for a text field whose typing goes straight to the project: one stay in the field is one step, and its undo keys step the app's history. */
export const useTypedHistory = (field: RefObject<HTMLInputElement | HTMLTextAreaElement | null>) => {
  const store = useEditorStore();
  const burst = useRef<string | null>(null);
  const endBurst = (): void => {
    burst.current = null;
  };
  const history = (step: 'undo' | 'redo'): void => {
    endBurst();
    if (step === 'undo') store.undo();
    else store.redo();
  };
  const historyRef = useRef(history);
  historyRef.current = history;
  // React's onBeforeInput is not the native event, which alone carries the history input types the menu's Undo sends to a field.
  useEffect(() => {
    const node = field.current;
    if (!node) return;
    const onBeforeInput = (event: Event): void => {
      if (!(event instanceof InputEvent) || (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo')) return;
      event.preventDefault();
      historyRef.current(event.inputType === 'historyUndo' ? 'undo' : 'redo');
    };
    node.addEventListener('beforeinput', onBeforeInput);
    return () => {
      node.removeEventListener('beforeinput', onBeforeInput);
    };
  }, [field]);
  return {
    /** The gesture id of the current run of typing. */
    typing: (): string => (burst.current ??= crypto.randomUUID()),
    endBurst,
    onHistoryKey: (event: KeyboardEvent): void => {
      const id = pageShortcut({ key: event.key, control: event.ctrlKey, meta: event.metaKey, alt: event.altKey, shift: event.shiftKey }, isMac);
      if (id !== 'edit.undo' && id !== 'edit.redo') return;
      event.preventDefault();
      history(id === 'edit.undo' ? 'undo' : 'redo');
    },
  };
};
