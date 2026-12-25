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
});
