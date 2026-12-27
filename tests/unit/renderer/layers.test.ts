import { describe, expect, it } from 'vitest';
import { newTextLayer } from '../../../src/renderer/layers';
import { createBlankProject } from '../../../src/shared/model/blank';
import { layerInRange } from '../../../src/shared/ranges';
import { idCounter } from './state/fixtures';

describe('newTextLayer', () => {
  const project = createBlankProject('Test', () => new Date(0), idCounter());

  it.each([
    [{ width: 1320, height: 2868 }, 119],
    [{ width: 2853, height: 2007 }, 240],
  ])('sizes the text to the slide width within the text size range on %j', (design, size) => {
    const layer = newTextLayer(project, design, 'Text', 'Hello');
    expect(layer.size).toBe(size);
    expect(layerInRange(layer)).toBe(true);
  });

  it('centres the box in the safe area and keeps it inside', () => {
    const layer = newTextLayer(project, { width: 1000, height: 2000 }, 'Text', 'Hello', { top: 200, right: 0, bottom: 0, left: 100 });
    expect(layer.x + layer.w / 2).toBeCloseTo(550, 0);
    expect(layer.y + layer.h / 2).toBeCloseTo(1100, 0);
    expect(layer.x).toBeGreaterThanOrEqual(100);
    expect(layer.x + layer.w).toBeLessThanOrEqual(1000);
  });

  it('steps down by 8 % of the safe height past texts already at its place, and wraps to the top of the safe area', () => {
    const design = { width: 1000, height: 2000 };
    const insets = { top: 200, right: 0, bottom: 0, left: 100 };
    const first = newTextLayer(project, design, 'Text', 'Hello', insets);
    const second = newTextLayer(project, design, 'Text', 'Hello', insets, [first]);
    expect(second.x).toBe(first.x);
    expect(second.y).toBe(first.y + 144);
    const ys: number[] = [first.y];
    const placed = [first];
    for (let count = 0; count < 8; count += 1) {
      const next = newTextLayer(project, design, 'Text', 'Hello', insets, placed);
      placed.push(next);
      ys.push(next.y);
      expect(next.y).toBeGreaterThanOrEqual(200);
      expect(next.y + next.h).toBeLessThanOrEqual(2000);
    }
    expect(ys).toEqual([956, 1100, 1244, 1388, 1532, 1676, 200, 344, 488]);
  });
});
