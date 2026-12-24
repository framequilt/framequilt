import type { Rect } from '../engine/geometry';
import type { Insets, Size } from '../engine/mapping';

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

// The smallest shift within the threshold that lands one of `values` on a target, or 0.
const nearest = (values: readonly number[], targets: readonly number[], threshold: number): number => {
  let best = 0;
  let distance = Infinity;
  for (const value of values) {
    for (const target of targets) {
      const shift = target - value;
      if (Math.abs(shift) <= threshold && Math.abs(shift) < distance) {
        best = shift;
        distance = Math.abs(shift);
      }
    }
  }
  return best;
};

/** Shift that snaps the box's edges or centre to the nearest target on each axis. */
export const snapOffset = (box: Rect, targets: SnapTargets, threshold: number): { dx: number; dy: number } => ({
  dx: nearest(edges(box.x, box.width), targets.x, threshold),
  dy: nearest(edges(box.y, box.height), targets.y, threshold),
});

export const snapValue = (value: number, targets: readonly number[], threshold: number): number => value + nearest([value], targets, threshold);

const matches = (values: readonly number[], targets: readonly number[]): number[] =>
  [...new Set(targets.filter((target) => values.some((value) => Math.abs(value - target) < 1e-6)))].sort((a, b) => a - b);

/** Targets that an edge or the centre of the box lies on, for the snap indicator lines. */
export const snapLines = (box: Rect, targets: SnapTargets): SnapTargets => ({
  x: matches(edges(box.x, box.width), targets.x),
  y: matches(edges(box.y, box.height), targets.y),
});
