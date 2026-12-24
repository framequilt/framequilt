import { describe, expect, it } from 'vitest';
import { applyCommand } from '../../../../src/renderer/state/commands';
import type { EditorState } from '../../../../src/renderer/state/editor';
import { alignCommand, distributeCommand, nudgeCommand, selectionBounds } from '../../../../src/renderer/state/selection';
import catalog from '../../../../src/shared/locales/en.json';
import { deps, group, layer, run, shape, stateWith } from './fixtures';

const selected = (state: EditorState, layerIds: string[]): EditorState => applyCommand(state, { type: 'select', layerIds }, deps());

const three = (): EditorState =>
  selected(
    stateWith([shape('a', { x: 0, y: 0, w: 100, h: 100 }), shape('b', { x: 150, y: 500, w: 50, h: 50 }), shape('c', { x: 500, y: 100, w: 100, h: 300 })]),
    ['a', 'b', 'c'],
  );

describe('selectionBounds', () => {
  it('is null for an empty selection', () => {
    expect(selectionBounds(stateWith([shape('a')]))).toBeNull();
  });

  it('covers the rotated boxes of the selected layers', () => {
    const state = selected(stateWith([shape('a', { x: 0, y: 0, w: 100, h: 100 }), shape('b', { x: 300, y: 0, w: 200, h: 100, rotation: 90 })]), ['a', 'b']);
    const bounds = selectionBounds(state);
    expect(bounds?.x).toBeCloseTo(0, 9);
    expect(bounds?.y).toBeCloseTo(-50, 9);
    expect(bounds?.width).toBeCloseTo(450, 9);
    expect(bounds?.height).toBeCloseTo(200, 9);
  });

  it('places a child of a rotated group where the group draws it', () => {
    const state = selected(stateWith([shape('a', { x: 0, y: 0, w: 100, h: 100 }), group('g', ['a'], { x: 0, y: 0, w: 200, h: 200, rotation: 180 })]), ['a']);
    const bounds = selectionBounds(state);
    expect(bounds?.x).toBeCloseTo(100, 9);
    expect(bounds?.y).toBeCloseTo(100, 9);
  });
});

describe('alignCommand', () => {
  it.each([
    ['left', 'x', [0, 0, 0]],
    ['centre', 'x', [250, 275, 250]],
    ['right', 'x', [500, 550, 500]],
    ['top', 'y', [0, 0, 0]],
    ['middle', 'y', [225, 250, 125]],
    ['bottom', 'y', [450, 500, 250]],
  ] as const)('aligns the selection to its %s edge', (edge, axis, expected) => {
    const command = alignCommand(three(), edge);
    if (!command) throw new Error('no command');
    const after = run(three(), command);
    expect(['a', 'b', 'c'].map((id) => layer(after, id)[axis])).toEqual(expected);
  });

  it('gives no command for an empty selection', () => {
    expect(alignCommand(stateWith([shape('a')]), 'left')).toBeNull();
  });

  it.each([
    ['left', 'x', 0],
    ['centre', 'x', 1320 / 2 - 100],
    ['right', 'x', 1320 - 200],
    ['top', 'y', 0],
    ['middle', 'y', 2868 / 2 - 50],
    ['bottom', 'y', 2868 - 100],
  ] as const)('aligns a single layer to the %s of the slide', (edge, axis, expected) => {
    const state = selected(stateWith([shape('a', { x: 100, y: 100, w: 200, h: 100 })]), ['a']);
    const command = alignCommand(state, edge);
    if (!command) throw new Error('no command');
    expect(layer(run(state, command), 'a')[axis]).toBeCloseTo(expected, 9);
  });

  it('labels each align and distribute action on its own', () => {
    const labels = [
      ...(['left', 'centre', 'right', 'top', 'middle', 'bottom'] as const).map((edge) => alignCommand(three(), edge)?.label),
      distributeCommand(three(), 'horizontal')?.label,
      distributeCommand(three(), 'vertical')?.label,
    ];
    expect(new Set(labels).size).toBe(8);
    for (const label of labels) expect(catalog).toHaveProperty([label ?? 'missing']);
  });
});

describe('distributeCommand', () => {
  it.each([
    ['horizontal', 'x', [0, 275, 500]],
    ['vertical', 'y', [0, 500, 150]],
  ] as const)('spaces the selection evenly on the %s axis', (axis, key, expected) => {
    const command = distributeCommand(three(), axis);
    if (!command) throw new Error('no command');
    expect(['a', 'b', 'c'].map((id) => layer(run(three(), command), id)[key])).toEqual(expected);
  });

  it('gives no command for fewer than three layers', () => {
    expect(distributeCommand(selected(three(), ['a', 'b']), 'horizontal')).toBeNull();
  });
});

describe('nudgeCommand', () => {
  it.each([
    ['left', false, -1, 0],
    ['right', false, 1, 0],
    ['up', true, 0, -10],
    ['down', true, 0, 10],
  ] as const)('nudges the selection %s (large: %s)', (direction, large, dx, dy) => {
    const command = nudgeCommand(three(), direction, large);
    if (!command) throw new Error('no command');
    expect(layer(run(three(), command), 'b')).toMatchObject({ x: 150 + dx, y: 500 + dy });
  });

  it('gives no command for an empty selection', () => {
    expect(nudgeCommand(stateWith([shape('a')]), 'left', false)).toBeNull();
  });
});
