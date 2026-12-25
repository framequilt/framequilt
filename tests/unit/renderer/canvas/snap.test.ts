import { describe, expect, it } from 'vitest';
import { startFrames } from '../../../../src/renderer/canvas/gesture';
import { minSnapUnits, originsOf, snapAxes, snapLines, snappedMove, snappedStart, snapOffset, snapTargets, snapThresholdAt, snapValue } from '../../../../src/renderer/canvas/snap';
import { applyCommand } from '../../../../src/renderer/state/commands';
import type { EditorState } from '../../../../src/renderer/state/editor';
import { selectionBounds } from '../../../../src/renderer/state/selection';
import type { Layer } from '../../../../src/shared/model/types';
import { deps, group, layer, shape, stateWith } from '../state/fixtures';

const design = { width: 1000, height: 2000 };
const insets = { top: 100, right: 50, bottom: 100, left: 50 };
const other = { x: 300, y: 400, width: 200, height: 100 };
const targets = snapTargets(design, insets, [other]);

describe('snapTargets', () => {
  it('lists slide edges and centres, safe-area guides, and the edges and centres of other layers', () => {
    expect(targets.x).toEqual([0, 500, 1000, 50, 950, 300, 400, 500]);
    expect(targets.y).toEqual([0, 1000, 2000, 100, 1900, 400, 450, 500]);
  });
});

describe('snapOffset', () => {
  it.each([
    ['left edge to the slide edge', { x: 4, y: 703, width: 100, height: 100 }, { dx: -4, dy: 0 }],
    ['centre to the slide centre', { x: 445, y: 703, width: 100, height: 100 }, { dx: 5, dy: 0 }],
    ['right edge to the left edge of another layer', { x: 196, y: 703, width: 100, height: 100 }, { dx: 4, dy: 0 }],
    ['top edge to the safe-area guide', { x: 703, y: 106, width: 100, height: 100 }, { dx: 0, dy: -6 }],
    ['both axes at once', { x: 297, y: 1903, width: 100, height: 100 }, { dx: 3, dy: -3 }],
    ['nothing beyond the threshold', { x: 707, y: 707, width: 100, height: 100 }, { dx: 0, dy: 0 }],
    ['edge that lies nearest to a target', { x: 47, y: 703, width: 2, height: 100 }, { dx: 1, dy: 0 }],
  ])('snaps the %s', (_name, box, expected) => {
    expect(snapOffset(box, targets, minSnapUnits)).toEqual(expected);
  });
});

describe('snapValue', () => {
  it.each([
    [303, 300],
    [994, 1000],
    [507, 507],
    [-6, 0],
  ])('snaps %d to %d', (value, expected) => {
    expect(snapValue(value, targets.x, minSnapUnits)).toBe(expected);
  });
});

describe('snapLines', () => {
  it.each([
    ['every target a box edge or centre lies on', { x: 0, y: 450, width: 300, height: 100 }, { x: [0, 300], y: [450, 500] }],
    ['none for a box off every target', { x: 10, y: 10, width: 10, height: 10 }, { x: [], y: [] }],
  ])('shows %s', (_name, box, expected) => {
    expect(snapLines(box, targets)).toEqual(expected);
  });
});

describe('snapThresholdAt', () => {
  // A phone slide: at 100% its 2868 unit side is 640 CSS px.
  const phone = 640 / 2868;
  it.each([
    ['fit zoom (85%)', phone * 0.85, 6 / (phone * 0.85)],
    ['100%', phone, 6 / phone],
    ['200%', phone * 2, 6 / (phone * 2)],
    ['a scale where 6 px is less than 6 units', 2, 6],
  ])('is 6 screen pixels in design units, but at least 6 units, at %s', (_name, unitPx, expected) => {
    expect(snapThresholdAt(unitPx)).toBeCloseTo(expected, 9);
  });

  it('is about 31.6, 26.9 and 13.4 units at fit, 100% and 200% for a phone slide', () => {
    expect([phone * 0.85, phone, phone * 2].map((unitPx) => Math.round(snapThresholdAt(unitPx) * 10) / 10)).toEqual([31.6, 26.9, 13.4]);
  });
});

describe('snappedStart', () => {
  // A phone slide with a centred square, dragged by whole CSS pixels at the fitted scale of a 1100 and a 1280 px window.
  const phoneSlide = { width: 1320, height: 2868 };
  const square = { x: 396, y: 1170, width: 528, height: 528 };
  const slideTargets = snapTargets(phoneSlide, { top: 0, right: 0, bottom: 0, left: 0 }, []);
  const scales = [
    ['1100 px', 204 / 1320],
    ['1280 px', 333 / 1320],
  ] as const;
  const cases = [
    ['left', 'x', 0, 0],
    ['centre', 'x', 0.5, 660],
    ['right', 'x', 1, 1320],
    ['top', 'y', 0, 0],
    ['middle', 'y', 0.5, 1434],
    ['bottom', 'y', 1, 2868],
  ] as const;
  it.each(scales.flatMap(([window, scale]) => cases.map(([edge, axis, share, target]) => [edge, window, scale, axis, share, target] as const)))(
    'puts the %s edge exactly on its target in a %s window',
    (_edge, _window, scale, axis, share, target) => {
      const size = axis === 'x' ? square.width : square.height;
      const origin = square[axis];
      // Four units short of the target, then rounded to the whole pixel a pointer reports.
      const delta = Math.round((target - share * size - 4 - origin) * scale) / scale;
      const box = { ...square, [axis]: origin + delta };
      const snap = snapAxes(box, slideTargets, snapThresholdAt(scale))[axis];
      expect(snap).toEqual({ target, edge: share * size });
      if (!snap) return;
      // The layer has already moved part of the way, as it has after earlier pointer moves of the same drag.
      const now = origin + delta * 0.9;
      const stored = now + (snappedStart(snap, origin, origin) - now);
      expect(stored + share * size).toBe(target);
    },
  );

  it('keeps the offset of a layer that does not start the box', () => {
    expect(snappedStart({ target: 0, edge: 0 }, 100, 130)).toBe(30);
  });
});

describe('snappedMove', () => {
  // A drag in a 1280 by 800 window: the slide sits at a fractional left edge, 250 CSS px wide for its 1320 units.
  const phoneSlide = { width: 1320, height: 2868 };
  const left = 545.0418701171875;
  const top = 93.5;
  const scale = 250 / 1320;
  const slideTargets = snapTargets(phoneSlide, { top: 0, right: 0, bottom: 0, left: 0 }, []);
  const designAt = (px: { x: number; y: number }) => ({ x: (px.x - left) / scale, y: (px.y - top) / scale });
  const path = (from: { x: number; y: number }, by: { x: number; y: number }, moves: number) =>
    [from, ...Array.from({ length: moves }, (_, k) => ({ x: from.x + Math.round((by.x * (k + 1)) / moves), y: from.y + Math.round((by.y * (k + 1)) / moves) }))];

  // Each pointer move goes through the store, as the canvas does: the next move starts from the layer where the last one put it.
  const drag = (pointer: { x: number; y: number }[]): EditorState => {
    let state = applyCommand(stateWith([shape('a', { x: 396, y: 1170, w: 528, h: 528 })]), { type: 'select', layerIds: ['a'] }, deps());
    const bounds = selectionBounds(state);
    if (!bounds) throw new Error('no selection');
    const start = { frames: startFrames(state), origins: originsOf(state), bounds, targets: slideTargets };
    const [first, ...moves] = pointer;
    if (!first) throw new Error('no path');
    for (const px of moves) {
      const delta = { x: designAt(px).x - designAt(first).x, y: designAt(px).y - designAt(first).y };
      for (const command of snappedMove(state, start, delta, snapThresholdAt(scale)).commands) state = applyCommand(state, command, deps());
    }
    return state;
  };

  it.each([
    ['x on the left slide edge', path({ x: 640, y: 367 }, { x: -72, y: 0 }, 10), 'x', 0],
    ['x at 792, its right side on the right slide edge', path({ x: 640, y: 367 }, { x: 73, y: 0 }, 10), 'x', 792],
    ['y on the top slide edge', path({ x: 670, y: 396 }, { x: 0, y: -220 }, 2), 'y', 0],
  ] as const)('stores %s exactly', (_name, pointer, axis, target) => {
    expect(layer(drag(pointer), 'a')[axis]).toBe(target);
  });
});

describe('originsOf', () => {
  it.each<[string, Layer[], boolean]>([
    ['a top-level layer', [shape('a')], false],
    ['a layer in a rotated group', [shape('a'), group('g', ['a'], { rotation: 30 })], true],
    ['a layer in a flipped group', [shape('a'), group('g', ['a'], { flipY: true })], true],
  ])('marks whether the axes of %s follow the slide', (_name, layers, turned) => {
    const state = applyCommand(stateWith(layers), { type: 'select', layerIds: ['a'] }, deps());
    expect(originsOf(state)).toEqual([{ x: 100, y: 100, turned }]);
  });
});
