import { describe, expect, it } from 'vitest';
import { dropIndex, groupChoices, keyMove, outOfGroup, treeDrop, treeRows, type KeyMove, type TreeDrop } from '../../../src/renderer/layer-tree';
import { group, shape } from './state/fixtures';

// Bottom to top: a, then group g holding b and c, then d.
const layers = [shape('a'), shape('b'), shape('c'), group('g', ['b', 'c']), shape('d')];

describe('treeRows', () => {
  it('lists the layers top first, with each group open and its children under it', () => {
    expect(treeRows(layers, new Set()).map((row) => [row.layer.id, row.depth, row.posInSet, row.setSize, row.expanded])).toEqual([
      ['d', 0, 1, 3, undefined],
      ['g', 0, 2, 3, true],
      ['c', 1, 1, 2, undefined],
      ['b', 1, 2, 2, undefined],
      ['a', 0, 3, 3, undefined],
    ]);
  });

  it('hides the children of a closed group', () => {
    expect(treeRows(layers, new Set(['g'])).map((row) => row.layer.id)).toEqual(['d', 'g', 'a']);
  });

  it('lists 200 layers in under 20 ms', () => {
    const many = Array.from({ length: 200 }, (_, index) => shape(`s${String(index)}`));
    const start = performance.now();
    treeRows(many, new Set());
    expect(performance.now() - start).toBeLessThan(20);
  });
});

describe('treeDrop', () => {
  const rows = treeRows(layers, new Set());
  const row = (id: string) => {
    const found = rows.find((candidate) => candidate.layer.id === id);
    if (!found) throw new Error(id);
    return found;
  };

  it.each<[string, string, number, ReturnType<typeof treeDrop>]>([
    ['above a layer', 'a', 0.1, { parentId: null, anchor: 'a', above: true }],
    ['below a layer', 'a', 0.9, { parentId: null, anchor: 'a', above: false }],
    ['into the middle of a group, on top', 'g', 0.5, { parentId: 'g', anchor: null, above: true }],
    ['below an open group, as its top child', 'g', 0.9, { parentId: 'g', anchor: null, above: true }],
    ['above a grouped layer', 'b', 0.2, { parentId: 'g', anchor: 'b', above: true }],
  ])('drops %s', (_name, id, fraction, expected) => {
    expect(treeDrop(layers, row(id), fraction, ['d'])).toEqual(expected);
  });

  it('drops below a closed group beside it, not into it', () => {
    const closed = treeRows(layers, new Set(['g'])).find((candidate) => candidate.layer.id === 'g');
    if (!closed) throw new Error('g');
    expect(treeDrop(layers, closed, 0.9, ['d'])).toEqual({ parentId: null, anchor: 'g', above: false });
  });

  it.each([
    ['onto a dragged layer', 'd', ['d']],
    ['into the dragged group', 'b', ['g']],
  ])('refuses a drop %s', (_name, id, moving) => {
    expect(treeDrop(layers, row(id), 0.1, moving)).toBeNull();
  });
});

describe('dropIndex', () => {
  it.each<[string, Parameters<typeof dropIndex>[2], number]>([
    ['above a', { parentId: null, anchor: 'a', above: true }, 1],
    ['below a', { parentId: null, anchor: 'a', above: false }, 0],
    ['on top of the slide', { parentId: null, anchor: null, above: true }, 2],
    ['on top of the group', { parentId: 'g', anchor: null, above: true }, 2],
  ])('places d %s at sibling index %s', (_name, drop, expected) => {
    expect(dropIndex(layers, 'd', drop)).toBe(expected);
  });
});

describe('keyMove', () => {
  // Rows top first: d, g (open: c, b), a.
  it.each<[string, KeyMove, boolean, TreeDrop | null]>([
    ['d', 'up', false, null],
    ['a', 'up', false, { parentId: 'g', anchor: 'b', above: false }],
    ['a', 'up', true, { parentId: null, anchor: 'g', above: true }],
    ['b', 'up', false, { parentId: 'g', anchor: 'c', above: true }],
    ['c', 'up', false, { parentId: null, anchor: 'g', above: true }],
    ['g', 'up', false, { parentId: null, anchor: 'd', above: true }],
    ['d', 'down', false, { parentId: 'g', anchor: null, above: true }],
    ['d', 'down', true, { parentId: null, anchor: 'g', above: false }],
    ['c', 'down', false, { parentId: 'g', anchor: 'b', above: false }],
    ['b', 'down', false, { parentId: null, anchor: 'g', above: false }],
    ['g', 'down', false, { parentId: null, anchor: 'a', above: false }],
    ['a', 'down', false, null],
    ['b', 'out', false, { parentId: null, anchor: 'g', above: false }],
    ['a', 'out', false, null],
    ['a', 'in', false, { parentId: 'g', anchor: 'b', above: false }],
    ['a', 'in', true, { parentId: 'g', anchor: 'b', above: false }],
    ['d', 'in', false, null],
    ['g', 'in', false, null],
  ])('moves %s %s (group closed: %s) to %o', (id, direction, closed, expected) => {
    expect(keyMove(layers, closed ? new Set(['g']) : new Set(), id, direction)).toEqual(expected);
  });
});

describe('groupChoices', () => {
  it('offers every group except the moving layers and the groups inside them', () => {
    const nested = [...layers, group('h', ['g', 'd'])];
    expect(groupChoices(nested, ['a']).map((layer) => layer.id)).toEqual(['g', 'h']);
    expect(groupChoices(nested, ['h'])).toEqual([]);
    expect(groupChoices(nested, ['d']).map((layer) => layer.id)).toEqual(['g', 'h']);
  });
});

describe('outOfGroup', () => {
  it.each<[string[], TreeDrop | null]>([
    [['b'], { parentId: null, anchor: 'g', above: false }],
    [['b', 'c'], { parentId: null, anchor: 'g', above: false }],
    [['b', 'a'], null],
    [['a'], null],
    [[], null],
  ])('puts %o just under their shared group: %o', (ids, expected) => {
    expect(outOfGroup(layers, ids)).toEqual(expected);
  });
});
