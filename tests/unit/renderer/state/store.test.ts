import { describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '../../../../src/renderer/state/store';
import { deps, projectWith, shape } from './fixtures';

const store = () => createEditorStore(projectWith([shape('a')]), deps());

describe('createEditorStore', () => {
  it('calls each listener once per change and keeps the state stable between changes', () => {
    const editor = store();
    const listener = vi.fn();
    editor.subscribe(listener);
    const before = editor.getState();
    expect(editor.getState()).toBe(before);
    editor.dispatch({ type: 'moveLayers', moves: [{ id: 'a', dx: 5, dy: 0 }] });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(editor.getState()).not.toBe(before);
    expect(editor.getState().project.slides[0]?.layers[0]?.x).toBe(105);
  });

  it('adds no undo step for a property edit of a locked layer', () => {
    const editor = createEditorStore(projectWith([shape('a', { locked: true })]), deps());
    editor.dispatch({ type: 'setLayerProps', layerIds: ['a'], patch: { opacity: 0.4 } });
    expect(editor.canUndo()).toBe(false);
  });

  it('does not call listeners for a command that changes nothing', () => {
    const editor = store();
    const listener = vi.fn();
    editor.subscribe(listener);
    editor.dispatch({ type: 'moveLayers', moves: [{ id: 'missing', dx: 5, dy: 0 }] });
    editor.dispatch({ type: 'clearSelection' });
    editor.undo();
    editor.redo();
    editor.markSaved();
    expect(listener).not.toHaveBeenCalled();
  });

  it('notifies on undo, redo and mark saved, and reports what can be undone', () => {
    const editor = store();
    const listener = vi.fn();
    editor.subscribe(listener);
    editor.dispatch({ type: 'rotateLayers', layerIds: ['a'], rotation: 45 });
    expect(editor.canUndo()).toBe(true);
    expect(editor.undoLabel()).toBe('history.rotateLayers');
    editor.undo();
    expect(editor.canRedo()).toBe(true);
    expect(editor.redoLabel()).toBe('history.rotateLayers');
    editor.redo();
    expect(editor.getState().dirty).toBe(true);
    editor.markSaved();
    expect(editor.getState().dirty).toBe(false);
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it('stops calling a listener after it unsubscribes', () => {
    const editor = store();
    const listener = vi.fn();
    const unsubscribe = editor.subscribe(listener);
    unsubscribe();
    editor.dispatch({ type: 'select', layerIds: ['a'] });
    expect(listener).not.toHaveBeenCalled();
  });
});
