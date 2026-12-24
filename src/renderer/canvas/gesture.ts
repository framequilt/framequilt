import type { Id, Layer, Point } from '../../shared/model/types';
import type { Command } from '../state/commands';
import type { EditorState } from '../state/editor';
import { rootsOf } from '../state/tree';
import { frameRect, frameToLayer, layerFrame, rotateFrame, scaleFrame, type Frame } from './transform';

/** A selected layer and its frame on the slide when the gesture began. */
export type StartFrame = { id: Id; frame: Frame };

const slideLayers = (state: EditorState): Layer[] => state.project.slides.find((slide) => slide.id === state.slideId)?.layers ?? [];

// The selected layers no other selected layer encloses, in slide order: a group carries what it holds.
const selectedRoots = (state: EditorState): Layer[] => {
  const layers = slideLayers(state);
  return rootsOf(layers, state.selection).flatMap((id) => layers.filter((layer) => layer.id === id));
};

export const startFrames = (state: EditorState): StartFrame[] => {
  const layers = slideLayers(state);
  return selectedRoots(state).map((layer) => ({ id: layer.id, frame: layerFrame(layers, layer) }));
};

// Pairs each start frame with the layer now selected in its place; after a duplicate the copies stand in for the originals, in the same order.
const paired = (state: EditorState, starts: readonly StartFrame[]): { layer: Layer; start: Frame }[] =>
  selectedRoots(state).flatMap((layer, index) => {
    const start = starts[index];
    return start ? [{ layer, start: start.frame }] : [];
  });

/** Moves each selected layer to its start place plus `delta` on the slide, from wherever the gesture has put it so far. */
export const moveCommands = (state: EditorState, starts: readonly StartFrame[], delta: Point): Command[] => {
  const layers = slideLayers(state);
  const moves = paired(state, starts).map(({ layer, start }) => {
    const now = layerFrame(layers, layer);
    return { id: layer.id, dx: start.cx + delta.x - now.cx, dy: start.cy + delta.y - now.cy };
  });
  return [{ type: 'moveLayers', moves, label: 'history.moveLayers' }];
};

/** A single layer takes the `to` frame; several layers scale from the `from` box to the `to` box. */
export const resizeCommands = (state: EditorState, starts: readonly StartFrame[], from: Frame, to: Frame): Command[] => {
  const layers = slideLayers(state);
  const pairs = paired(state, starts);
  return pairs.map(({ layer, start }) => {
    const { x, y, w, h } = frameToLayer(layers, layer, pairs.length === 1 ? to : scaleFrame(start, frameRect(from), frameRect(to)));
    return { type: 'resizeLayer', layerId: layer.id, x, y, w, h, label: 'history.resizeLayer' };
  });
};

/** Turns each selected layer by `degrees` about `about`, moving it round that point. */
export const rotateCommands = (state: EditorState, starts: readonly StartFrame[], about: Point, degrees: number): Command[] => {
  const layers = slideLayers(state);
  return paired(state, starts).flatMap(({ layer, start }): Command[] => {
    const { x, y, w, h, rotation } = frameToLayer(layers, layer, rotateFrame(start, about, degrees));
    return [
      { type: 'rotateLayers', layerIds: [layer.id], rotation, label: 'history.rotateLayers' },
      { type: 'resizeLayer', layerId: layer.id, x, y, w, h, label: 'history.rotateLayers' },
    ];
  });
};
