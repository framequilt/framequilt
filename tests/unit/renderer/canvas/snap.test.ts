import { describe, expect, it } from 'vitest';
import { minSnapUnits, snapLines, snapOffset, snapTargets, snapThresholdAt, snapValue } from '../../../../src/renderer/canvas/snap';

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
