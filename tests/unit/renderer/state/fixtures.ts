import { expect } from 'vitest';
import type { Command } from '../../../../src/renderer/state/commands';
import { createEditorState, type EditorDeps, type EditorState } from '../../../../src/renderer/state/editor';
import { createSession, dispatch, redo, undo } from '../../../../src/renderer/state/history';
import { createBlankProject } from '../../../../src/shared/model/blank';
import { checkIntegrity } from '../../../../src/shared/model/integrity';
import type { AssetHash, DeviceLayer, GroupLayer, ImageLayer, Layer, LayerBase, Project, ShapeLayer } from '../../../../src/shared/model/types';

export const idCounter = (prefix = '00000000'): (() => string) => {
  let next = 0;
  return () => {
    next += 1;
    return `${prefix}-0000-4000-8000-${String(next).padStart(12, '0')}`;
  };
};

export const deps = (): EditorDeps => ({ newId: idCounter(), assetBytes: () => 0 });

export const shape = (id: string, extra: Partial<ShapeLayer> = {}): ShapeLayer => ({
  id,
  name: id,
  x: 100,
  y: 100,
  w: 200,
  h: 100,
  rotation: 0,
  opacity: 1,
  locked: false,
  hidden: false,
  type: 'shape',
  kind: 'rect',
  fill: '#FF0000',
  ...extra,
});

const base = (id: string): LayerBase => ({ id, name: id, x: 100, y: 100, w: 200, h: 100, rotation: 0, opacity: 1, locked: false, hidden: false });

export const imageLayer = (id: string, asset: AssetHash, extra: Partial<ImageLayer> = {}): ImageLayer => ({ ...base(id), type: 'image', asset, fit: 'cover', ...extra });

export const deviceLayer = (id: string, screenshotAsset: AssetHash | null): DeviceLayer => {
  const flat = { x: 0, y: 0 };
  return { ...base(id), type: 'device', deviceId: 'phone', finishId: 'black', style: 'flat', tilt: flat, screenshotAsset, screenshotFit: 'cover', screenshotOffset: flat, screenshotScale: 1, frameShadow: false, glare: false };
};

export const group = (id: string, children: string[], extra: Partial<GroupLayer> = {}): GroupLayer => ({
  id,
  name: id,
  x: 0,
  y: 0,
  w: 1000,
  h: 1000,
  rotation: 0,
  opacity: 1,
  locked: false,
  hidden: false,
  type: 'group',
  children,
  ...extra,
});

/** One size group; `slides[i]` lists the layers of slide i. */
export const projectWith = (...slides: Layer[][]): Project => {
  const blank = createBlankProject('Test', () => new Date(0), idCounter('ffffffff'));
  const template = blank.slides[0];
  if (!template) throw new Error('blank project has no slide');
  return {
    ...blank,
    slides: slides.map((layers, index) => ({ ...template, id: `slide-${String(index)}`, name: `Slide ${String(index + 1)}`, layers })),
  };
};

export const stateWith = (...slides: Layer[][]): EditorState => createEditorState(projectWith(...slides));

export const layersOf = (state: EditorState, slideIndex = 0): Layer[] => state.project.slides[slideIndex]?.layers ?? [];

export const layer = (state: EditorState, id: string, slideIndex = 0): Layer => {
  const found = layersOf(state, slideIndex).find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no layer ${id}`);
  return found;
};

/** Applies the command as one undo step and checks integrity and that undo then redo gives the same project. */
export const run = (state: EditorState, command: Command, editorDeps: EditorDeps = deps()): EditorState => {
  const session = { ...createSession(state.project), state };
  const after = dispatch(session, command, editorDeps);
  expect(checkIntegrity(after.state.project)).toEqual([]);
  const undone = undo(after);
  expect(undone.state.project).toBe(state.project);
  expect(redo(undone).state.project).toBe(after.state.project);
  return after.state;
};
