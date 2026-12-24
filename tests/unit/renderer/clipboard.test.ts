import { describe, expect, it } from 'vitest';
import { clipOf, pasteCommand } from '../../../src/renderer/clipboard';
import { createEditorState } from '../../../src/renderer/state/editor';
import { applyCommand } from '../../../src/renderer/state/commands';
import { deps, group, projectWith, shape } from './state/fixtures';

const state = (...slides: Parameters<typeof projectWith>) => createEditorState(projectWith(...slides));
const selecting = (ids: string[], ...slides: Parameters<typeof projectWith>) => applyCommand(state(...slides), { type: 'select', layerIds: ids }, deps());

describe('clipboard', () => {
  it('copies the selected layers with what they hold, in slide order', () => {
    const clip = clipOf(selecting(['g', 'x'], [shape('x'), shape('a'), group('g', ['a']), shape('y')]));
    expect(clip.map((layer) => layer.id)).toEqual(['x', 'a', 'g']);
  });

  it('copies a grouped layer out of its rotated group to the same place on the slide', () => {
    const clip = clipOf(selecting(['a'], [shape('a'), group('g', ['a'], { rotation: 90 })]));
    expect(clip).toHaveLength(1);
    expect(clip[0]?.rotation).toBe(90);
  });

  it('pastes onto another slide where the copies were, without an offset', () => {
    const clip = [shape('a', { x: 10, y: 20 })];
    const other = applyCommand(state([shape('a', { x: 10, y: 20 })], []), { type: 'setCurrentSlide', slideId: 'slide-1' }, deps());
    expect(pasteCommand(other, clip)).toEqual({ type: 'pasteLayers', layers: clip });
  });

  it.each([
    ['on its source', [shape('a', { x: 10, y: 20 })], 20],
    ['on its source and an earlier paste', [shape('a', { x: 10, y: 20 }), shape('copy', { x: 30, y: 40 })], 40],
  ])('offsets a paste that would sit exactly %s', (_name, onSlide, offset) => {
    const command = pasteCommand(state(onSlide), [shape('a', { x: 10, y: 20 })]);
    expect(command.layers[0]).toMatchObject({ x: 10 + offset, y: 20 + offset });
  });

  it('moves the children of a pasted group by the same offset', () => {
    const clip = [shape('a', { x: 10, y: 20 }), group('g', ['a'], { x: 0, y: 0 })];
    const command = pasteCommand(state([group('g2', [], { x: 0, y: 0 })]), clip);
    expect(command.layers.map((layer) => [layer.x, layer.y])).toEqual([[30, 40], [20, 20]]);
  });
});
