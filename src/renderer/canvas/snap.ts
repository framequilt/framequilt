import type { Layer, Point } from '../../shared/model/types';
import type { Rect } from '../engine/geometry';
import type { Insets, Size } from '../engine/mapping';
import type { Command } from '../state/commands';
import type { EditorState } from '../state/editor';
import { ancestorsOf, normaliseRotation, rootsOf } from '../state/tree';
import { moveCommands, type StartFrame } from './gesture';

export type SnapTargets = { x: number[]; y: number[] };

/** The threshold never falls below this many design units. */
export const minSnapUnits = 6;
const snapScreenPx = 6;

/** Snap threshold in design units: 6 screen pixels at the current scale (`unitPx` CSS px per design unit), but at least 6 units. */
export const snapThresholdAt = (unitPx: number): number => Math.max(minSnapUnits, snapScreenPx / unitPx);

const edges = (start: number, size: number): number[] => [start, start + size / 2, start + size];

/** Slide edges and centre lines, safe-area guides, then the edges and centres of the other layers' boxes. */
export const snapTargets = (design: Size, insets: Insets, boxes: readonly Rect[]): SnapTargets => ({
  x: [...edges(0, design.width), insets.left, design.width - insets.right, ...boxes.flatMap((box) => edges(box.x, box.width))],
  y: [...edges(0, design.height), insets.top, design.height - insets.bottom, ...boxes.flatMap((box) => edges(box.y, box.height))],
});

/** A target on one axis, and the offset from the box's start of the edge or centre that lands on it. */
export type Snap = { target: number; edge: number };

// The target within the threshold nearest to one of the `edges` (offsets from `start`), or null.
const nearest = (start: number, edges: readonly number[], targets: readonly number[], threshold: number): Snap | null => {
  let best: Snap | null = null;
  let distance = Infinity;
  for (const edge of edges) {
    for (const target of targets) {
      const shift = Math.abs(target - (start + edge));
      if (shift <= threshold && shift < distance) {
        best = { target, edge };
        distance = shift;
      }
    }
  }
  return best;
};

const offsets = (size: number): number[] => [0, size / 2, size];

/** The target each axis of the box snaps to by its edges or centre, or null on an axis with none in reach. */
export const snapAxes = (box: Rect, targets: SnapTargets, threshold: number): { x: Snap | null; y: Snap | null } => ({
  x: nearest(box.x, offsets(box.width), targets.x, threshold),
  y: nearest(box.y, offsets(box.height), targets.y, threshold),
});

const shiftTo = (start: number, snap: Snap | null): number => (snap ? snap.target - (start + snap.edge) : 0);

/** Shift that snaps the box's edges or centre to the nearest target on each axis. */
export const snapOffset = (box: Rect, targets: SnapTargets, threshold: number): { dx: number; dy: number } => {
  const { x, y } = snapAxes(box, targets, threshold);
  return { dx: shiftTo(box.x, x), dy: shiftTo(box.y, y) };
};

/**
 * Where a layer that began at `origin` starts once its selection, which began at `boxStart`, sits on the snap. Computed from the
 * target in one step, so the layer that begins the selection lands on the target with no rounding residue.
 */
export const snappedStart = (snap: Snap, boxStart: number, origin: number): number => snap.target - snap.edge + (origin - boxStart);

export const snapValue = (value: number, targets: readonly number[], threshold: number): number => nearest(value, [0], targets, threshold)?.target ?? value;

const matches = (values: readonly number[], targets: readonly number[]): number[] =>
  [...new Set(targets.filter((target) => values.some((value) => Math.abs(value - target) < 1e-6)))].sort((a, b) => a - b);

/** Targets that an edge or the centre of the box lies on, for the snap indicator lines. */
export const snapLines = (box: Rect, targets: SnapTargets): SnapTargets => ({
  x: matches(edges(box.x, box.width), targets.x),
  y: matches(edges(box.y, box.height), targets.y),
});

/** A moved layer's own position when the gesture began; `turned` when a group above it is rotated or flipped, so its x and y do not follow the slide's axes. */
export type Origin = Point & { turned: boolean };

export const slideLayers = (state: EditorState): Layer[] => state.project.slides.find((slide) => slide.id === state.slideId)?.layers ?? [];

// In the order moveCommands lists its moves.
export const originsOf = (state: EditorState): Origin[] => {
  const layers = slideLayers(state);
  return rootsOf(layers, state.selection).flatMap((id) => {
    const layer = layers.find((candidate) => candidate.id === id);
    const ancestors = ancestorsOf(layers, id);
    const turned = ancestors.some((group) => group.flipX || group.flipY) || normaliseRotation(ancestors.reduce((sum, group) => sum + group.rotation, 0)) !== 0;
    return layer ? [{ x: layer.x, y: layer.y, turned }] : [];
  });
};

// On a snapped axis each layer's position comes from the target in one step, so the stored value carries no rounding residue.
const exactMoves = (commands: Command[], layers: readonly Layer[], origins: readonly Origin[], bounds: Rect, snaps: { x: Snap | null; y: Snap | null }): Command[] =>
  commands.map((command) =>
    command.type !== 'moveLayers'
      ? command
      : {
          ...command,
          moves: command.moves.map((move, index) => {
            const origin = origins[index];
            const layer = layers.find((candidate) => candidate.id === move.id);
            if (!origin || !layer || origin.turned) return move;
            return {
              ...move,
              dx: snaps.x ? snappedStart(snaps.x, bounds.x, origin.x) - layer.x : move.dx,
              dy: snaps.y ? snappedStart(snaps.y, bounds.y, origin.y) - layer.y : move.dy,
            };
          }),
        },
  );

/** The commands that move the selection by `delta` from where it began, snapped to `targets` within `threshold`, and the delta after the snap. */
export const snappedMove = (
  state: EditorState,
  start: { frames: readonly StartFrame[]; origins: readonly Origin[]; bounds: Rect; targets: SnapTargets },
  delta: Point,
  threshold: number,
): { commands: Command[]; moved: Point } => {
  const box = { ...start.bounds, x: start.bounds.x + delta.x, y: start.bounds.y + delta.y };
  const offset = snapOffset(box, start.targets, threshold);
  const moved = { x: delta.x + offset.dx, y: delta.y + offset.dy };
  return { commands: exactMoves(moveCommands(state, start.frames, moved), slideLayers(state), start.origins, start.bounds, snapAxes(box, start.targets, threshold)), moved };
};
