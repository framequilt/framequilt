import type { Layer } from '../../shared/model/types';
import type { Rect } from '../engine/geometry';
import type { Command, LayerMove } from './commands';
import type { EditorState } from './editor';
import { boundsOfPoints, slideCorners } from './tree';

export type AlignEdge = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom';
export type NudgeDirection = 'left' | 'right' | 'up' | 'down';

type Placed = { layer: Layer; bounds: Rect };

const selected = (state: EditorState): Placed[] => {
  const layers = state.project.slides.find((slide) => slide.id === state.slideId)?.layers ?? [];
  return state.selection.flatMap((id) => {
    const layer = layers.find((candidate) => candidate.id === id);
    return layer ? [{ layer, bounds: boundsOfPoints(slideCorners(layers, layer)) }] : [];
  });
};

const union = (rects: readonly Rect[]): Rect | null =>
  rects.length === 0 ? null : boundsOfPoints(rects.flatMap((rect) => [{ x: rect.x, y: rect.y }, { x: rect.x + rect.width, y: rect.y + rect.height }]));

/** Slide-space bounds of the selected layers' rotated boxes, or null when nothing is selected. */
export const selectionBounds = (state: EditorState): Rect | null => union(selected(state).map((placed) => placed.bounds));

const moveCommand = (moves: LayerMove[]): Command | null => (moves.length === 0 ? null : { type: 'moveLayers', moves });

export const alignCommand = (state: EditorState, edge: AlignEdge): Command | null => {
  const placed = selected(state);
  const all = union(placed.map((item) => item.bounds));
  if (!all) return null;
  const offset = ({ x, y, width, height }: Rect): { dx: number; dy: number } => {
    switch (edge) {
      case 'left':
        return { dx: all.x - x, dy: 0 };
      case 'centre':
        return { dx: all.x + all.width / 2 - (x + width / 2), dy: 0 };
      case 'right':
        return { dx: all.x + all.width - (x + width), dy: 0 };
      case 'top':
        return { dx: 0, dy: all.y - y };
      case 'middle':
        return { dx: 0, dy: all.y + all.height / 2 - (y + height / 2) };
      case 'bottom':
        return { dx: 0, dy: all.y + all.height - (y + height) };
    }
  };
  return moveCommand(placed.map(({ layer, bounds }) => ({ id: layer.id, ...offset(bounds) })));
};

/** Equal gaps between the selected layers along an axis; the outermost two stay put. Needs three or more layers. */
export const distributeCommand = (state: EditorState, axis: 'horizontal' | 'vertical'): Command | null => {
  const placed = selected(state);
  if (placed.length < 3) return null;
  const start = (rect: Rect): number => (axis === 'horizontal' ? rect.x : rect.y);
  const size = (rect: Rect): number => (axis === 'horizontal' ? rect.width : rect.height);
  const sorted = [...placed].sort((a, b) => start(a.bounds) - start(b.bounds));
  const first = sorted[0]?.bounds;
  const last = sorted.at(-1)?.bounds;
  if (!first || !last) return null;
  const span = start(last) + size(last) - start(first);
  const gap = (span - sorted.reduce((sum, item) => sum + size(item.bounds), 0)) / (sorted.length - 1);
  let cursor = start(first);
  return moveCommand(
    sorted.map(({ layer, bounds }) => {
      const delta = cursor - start(bounds);
      cursor += size(bounds) + gap;
      return { id: layer.id, dx: axis === 'horizontal' ? delta : 0, dy: axis === 'vertical' ? delta : 0 };
    }),
  );
};

/** Moves the selection 1 design unit, or 10 when `large`. */
export const nudgeCommand = (state: EditorState, direction: NudgeDirection, large: boolean): Command | null => {
  const step = large ? 10 : 1;
  const dx = direction === 'left' ? -step : direction === 'right' ? step : 0;
  const dy = direction === 'up' ? -step : direction === 'down' ? step : 0;
  return moveCommand(state.selection.map((id) => ({ id, dx, dy })));
};
