import { describe, expect, it } from 'vitest';
import { deviceAt, hitTest, marqueeHits } from '../../../../src/renderer/canvas/hit';
import type { Layer } from '../../../../src/shared/model/types';
import { deviceLayer, group, shape } from '../state/fixtures';

const square = shape('square', { x: 0, y: 0, w: 200, h: 200, rotation: 45 });
const low = shape('low', { x: 0, y: 0, w: 400, h: 400 });
const high = shape('high', { x: 100, y: 100, w: 100, h: 100 });
const child = shape('child', { x: 600, y: 600, w: 100, h: 100 });
const sibling = shape('sibling', { x: 800, y: 600, w: 100, h: 100 });
const pair = group('pair', ['child', 'sibling'], { x: 600, y: 600, w: 300, h: 100 });

describe('hitTest', () => {
  it.each<[string, Layer[], { x: number; y: number }, string | null, string | null]>([
    ['the centre of a rotated layer', [square], { x: 100, y: 100 }, null, 'square'],
    ['a point inside the turned box but outside the unturned one', [square], { x: 100, y: -30 }, null, 'square'],
    ['a corner the turn moved away', [square], { x: 2, y: 2 }, null, null],
    ['the top of two overlapping layers', [low, high], { x: 150, y: 150 }, null, 'high'],
    ['the lower layer where only it lies', [low, high], { x: 50, y: 50 }, null, 'low'],
    ['past a hidden layer', [low, { ...high, hidden: true }], { x: 150, y: 150 }, null, 'low'],
    ['past a locked layer', [low, { ...high, locked: true }], { x: 150, y: 150 }, null, 'low'],
    ['the group of a clicked child', [child, sibling, pair], { x: 650, y: 650 }, null, 'pair'],
    ['the child inside an entered group', [child, sibling, pair], { x: 850, y: 650 }, 'pair', 'sibling'],
    ['the top level outside an entered group', [low, child, sibling, pair], { x: 50, y: 50 }, 'pair', 'low'],
    ['no child of a hidden group', [child, sibling, { ...pair, hidden: true }], { x: 650, y: 650 }, null, null],
    ['no child of a locked group', [child, sibling, { ...pair, locked: true }], { x: 650, y: 650 }, null, null],
    ['a child where its rotated group draws it', [child, sibling, { ...pair, rotation: 180 }], { x: 650, y: 650 }, 'pair', 'sibling'],
    ['a child where its flipped group mirrors it', [child, sibling, { ...pair, flipX: true }], { x: 650, y: 650 }, 'pair', 'sibling'],
    ['nothing on empty slide area', [low], { x: 900, y: 900 }, null, null],
  ])('hits %s', (_name, layers, point, scope, expected) => {
    expect(hitTest(layers, point, scope)).toBe(expected);
  });
});

describe('deviceAt', () => {
  const phone = { ...deviceLayer('phone', null), x: 0, y: 0, w: 400, h: 800 };
  const front = { ...deviceLayer('front', null), x: 200, y: 0, w: 400, h: 800 };
  const caption = shape('caption', { x: 0, y: 0, w: 600, h: 200 });

  it.each<[string, Layer[], { x: number; y: number }, string | null]>([
    ['a device under a text or shape on top of it', [phone, caption], { x: 100, y: 100 }, 'phone'],
    ['the top device where two overlap', [phone, front], { x: 300, y: 400 }, 'front'],
    ['a device inside a group', [group('g', ['phone'], { x: 0, y: 0, w: 400, h: 800 }), phone], { x: 100, y: 400 }, 'phone'],
    ['nothing beside the devices', [phone], { x: 500, y: 400 }, null],
    ['nothing over a locked device', [{ ...phone, locked: true }], { x: 100, y: 400 }, null],
    ['nothing over a hidden device', [{ ...phone, hidden: true }], { x: 100, y: 400 }, null],
  ])('finds %s', (_name, layers, point, expected) => {
    expect(deviceAt(layers, point)).toBe(expected);
  });
});

describe('marqueeHits', () => {
  it.each<[string, Layer[], { x: number; y: number; width: number; height: number }, string | null, string[]]>([
    ['every layer the area touches', [low, high, child, sibling, pair], { x: 150, y: 150, width: 500, height: 500 }, null, ['low', 'high', 'pair']],
    ['a layer whose edge the area only meets', [high], { x: 200, y: 200, width: 10, height: 10 }, null, ['high']],
    ['no hidden or locked layer', [{ ...low, hidden: true }, { ...high, locked: true }], { x: 0, y: 0, width: 1000, height: 1000 }, null, []],
    ['the children of an entered group', [low, child, sibling, pair], { x: 0, y: 0, width: 1000, height: 1000 }, 'pair', ['child', 'sibling']],
    ['nothing outside every layer', [low], { x: 500, y: 500, width: 10, height: 10 }, null, []],
  ])('selects %s', (_name, layers, area, scope, expected) => {
    expect(marqueeHits(layers, area, scope)).toEqual(expected);
  });
});
