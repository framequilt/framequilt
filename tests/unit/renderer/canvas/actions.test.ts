import { describe, expect, it } from 'vitest';
import { actionCommands, canAct, type LayerAction } from '../../../../src/renderer/canvas/actions';
import { applyCommand } from '../../../../src/renderer/state/commands';
import type { EditorState } from '../../../../src/renderer/state/editor';
import { deps, group, layer, layersOf, shape, stateWith } from '../state/fixtures';

const select = (state: EditorState, ids: string[]): EditorState => applyCommand(state, { type: 'select', layerIds: ids }, deps());
const act = (state: EditorState, action: LayerAction): EditorState =>
  actionCommands(state, action, 'Group').reduce((current, command) => applyCommand(current, command, deps()), state);
const order = (state: EditorState): string[] => layersOf(state).map((item) => item.id);
const four = () => stateWith([shape('a'), shape('b'), shape('c'), shape('d')]);

describe('actionCommands', () => {
  it.each<[LayerAction, string[], string[]]>([
    ['front', ['a', 'b'], ['c', 'd', 'a', 'b']],
    ['back', ['c', 'd'], ['c', 'd', 'a', 'b']],
    ['forward', ['a', 'b'], ['c', 'a', 'b', 'd']],
    ['backward', ['c', 'd'], ['a', 'c', 'd', 'b']],
  ])('moves the selection %s and keeps its own order', (action, selection, expected) => {
    expect(order(act(select(four(), selection), action))).toEqual(expected);
  });

  it('shares one gesture across the commands of an action, so it is one undo step', () => {
    const ids = new Set(actionCommands(select(four(), ['a', 'b']), 'front', 'Group').map((command) => command.gestureId));
    expect(ids.size).toBe(1);
  });

  it.each<['lock' | 'hide', 'locked' | 'hidden']>([
    ['lock', 'locked'],
    ['hide', 'hidden'],
  ])('%s sets the flag, and clears it when every selected layer has it', (action, key) => {
    const once = act(select(four(), ['a', 'b']), action);
    expect([layer(once, 'a')[key], layer(once, 'b')[key]]).toEqual([true, true]);
    const twice = act(once, action);
    expect([layer(twice, 'a')[key], layer(twice, 'b')[key]]).toEqual([false, false]);
  });

  it('groups several layers and ungroups a selected group', () => {
    const grouped = act(select(four(), ['a', 'b']), 'group');
    expect(grouped.selection).toHaveLength(1);
    expect(layer(grouped, grouped.selection[0] ?? '').type).toBe('group');
    expect(order(act(grouped, 'ungroup'))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('duplicates and deletes the selection', () => {
    expect(order(act(select(four(), ['a']), 'duplicate'))).toHaveLength(5);
    expect(order(act(select(four(), ['a', 'c']), 'delete'))).toEqual(['b', 'd']);
  });
});

describe('canAct', () => {
  it.each<[LayerAction, string[], boolean]>([
    ['group', ['a'], false],
    ['group', ['a', 'b'], true],
    ['ungroup', ['a'], false],
    ['ungroup', ['g'], true],
    ['duplicate', [], false],
    ['delete', ['a'], true],
  ])('allows %s for the selection %o: %s', (action, selection, expected) => {
    const state = select(stateWith([shape('a'), shape('b'), shape('c'), group('g', ['c'])]), selection);
    expect(canAct(state, action)).toBe(expected);
  });
});
