import { beforeEach, describe, expect, it } from 'vitest';
import { placePoint, rotatePoint } from '../../../../src/renderer/engine/geometry';
import { panoramaStrip } from '../../../../src/renderer/engine/strip';
import { applyCommand, type Command, type LayerPatch, type UnsetKey } from '../../../../src/renderer/state/commands';
import { createEditorState, type EditorState } from '../../../../src/renderer/state/editor';
import type { Asset, Layer, PanoramaFill, Point, Project } from '../../../../src/shared/model/types';
import { deps, deviceLayer, group, imageLayer, layer, layersOf, projectWith, run, shape, stateWith } from './fixtures';

const ids = (state: EditorState, slideIndex = 0): string[] => layersOf(state, slideIndex).map((candidate) => candidate.id);
const box = (target: Layer) => ({ x: target.x, y: target.y, width: target.w, height: target.h });
const select = (state: EditorState, layerIds: string[]): EditorState => applyCommand(state, { type: 'select', layerIds }, deps());

// Where a corner of a layer lands on the slide once its own flip and rotation and each enclosing group's apply, as the engine draws it.
const worldCorner = (state: EditorState, id: string, corner: Point = { x: 0, y: 0 }): Point => {
  const target = layer(state, id);
  let point = placePoint({ x: target.x + corner.x * target.w, y: target.y + corner.y * target.h }, target);
  for (let child = target; ; ) {
    const parent = layersOf(state).find((candidate) => candidate.type === 'group' && candidate.children.includes(child.id));
    if (!parent) return point;
    point = placePoint(point, parent);
    child = parent;
  }
};

const expectSamePoint = (actual: Point, expected: Point): void => {
  expect(actual.x).toBeCloseTo(expected.x, 9);
  expect(actual.y).toBeCloseTo(expected.y, 9);
};

const unchanged = (state: EditorState, command: Command): void => {
  expect(applyCommand(state, command, deps())).toBe(state);
};

describe('layer commands', () => {
  it('adds a layer on top of the current slide with a new id and selects it', () => {
    const after = run(stateWith([shape('a')]), { type: 'addLayer', layer: shape('ignored', { name: 'Box' }) });
    const added = layersOf(after).at(-1);
    expect(layersOf(after)).toHaveLength(2);
    expect(added?.id).not.toBe('ignored');
    expect(added?.name).toBe('Box');
    expect(after.selection).toEqual([added?.id]);
    expect(after.dirty).toBe(true);
  });

  it('refuses a layer that would pass the 500 layer limit', () => {
    const full = stateWith(Array.from({ length: 500 }, (_, index) => shape(`l${String(index)}`)));
    unchanged(full, { type: 'addLayer', layer: shape('x') });
  });

  it('refuses a layer that points at an asset the project does not hold', () => {
    const image: Layer = { ...shape('i'), type: 'image', asset: 'f'.repeat(64), fit: 'cover' };
    unchanged(stateWith([]), { type: 'addLayer', layer: image });
  });

  it('deletes layers, skips locked ones and prunes the selection', () => {
    const start = select(stateWith([shape('a'), shape('b', { locked: true }), shape('c')]), ['a', 'b']);
    const after = run(start, { type: 'deleteLayers', layerIds: ['a', 'b'] });
    expect(ids(after)).toEqual(['b', 'c']);
    expect(after.selection).toEqual(['b']);
  });

  it('removes a deleted layer from the group that lists it', () => {
    const after = run(stateWith([shape('a'), shape('b'), group('g', ['a', 'b'])]), { type: 'deleteLayers', layerIds: ['a'] });
    expect(layer(after, 'g')).toMatchObject({ children: ['b'] });
  });

  it('removes a group, and an outer group left empty by it, when its last child goes', () => {
    const after = run(stateWith([shape('a'), group('g', ['a']), group('outer', ['g']), shape('z')]), { type: 'deleteLayers', layerIds: ['a'] });
    expect(ids(after)).toEqual(['z']);
  });

  it('deletes the layers a deleted group holds', () => {
    const after = run(stateWith([shape('a'), shape('b'), group('g', ['a', 'b']), shape('z')]), { type: 'deleteLayers', layerIds: ['g'] });
    expect(ids(after)).toEqual(['z']);
  });

  it('duplicates a layer above the original, offset by 20 units, with a new id, and selects the copy', () => {
    const after = run(stateWith([shape('a'), shape('b')]), { type: 'duplicateLayers', layerIds: ['a'] });
    const copy = layersOf(after)[1];
    expect(ids(after)).toEqual(['a', copy?.id, 'b']);
    expect(copy).toMatchObject({ ...shape('a'), id: copy?.id, x: 120, y: 120 });
    expect(after.selection).toEqual([copy?.id]);
  });

  it('duplicates a group with its children under new ids', () => {
    const after = run(stateWith([shape('a'), shape('b'), group('g', ['a', 'b'])]), { type: 'duplicateLayers', layerIds: ['g'] });
    expect(layersOf(after)).toHaveLength(6);
    const copy = layersOf(after).find((candidate) => candidate.type === 'group' && candidate.id !== 'g');
    if (copy?.type !== 'group') throw new Error('group not copied');
    expect(copy.children).toHaveLength(2);
    for (const child of copy.children) {
      expect(['a', 'b']).not.toContain(child);
      expect(layer(after, child)).toMatchObject({ x: 120, y: 120 });
    }
    expect(new Set(ids(after)).size).toBe(6);
  });

  it('adds the copy of a grouped layer to the same group', () => {
    const after = run(stateWith([shape('a'), group('g', ['a'])]), { type: 'duplicateLayers', layerIds: ['a'] });
    const copyId = ids(after)[1] ?? '';
    expect(layer(after, 'g')).toMatchObject({ children: ['a', copyId] });
  });

  it('moves layers by their deltas and skips locked ones', () => {
    const after = run(stateWith([shape('a'), shape('b', { locked: true })]), {
      type: 'moveLayers',
      moves: [
        { id: 'a', dx: 5, dy: -7 },
        { id: 'b', dx: 5, dy: -7 },
      ],
    });
    expect(layer(after, 'a')).toMatchObject({ x: 105, y: 93 });
    expect(layer(after, 'b')).toMatchObject({ x: 100, y: 100 });
  });

  it('moves the children of a moved group with it', () => {
    const start = stateWith([shape('a', { rotation: 15 }), group('g', ['a'], { rotation: 30 })]);
    const before = worldCorner(start, 'a');
    const after = run(start, { type: 'moveLayers', moves: [{ id: 'g', dx: 40, dy: 10 }] });
    expectSamePoint(worldCorner(after, 'a'), { x: before.x + 40, y: before.y + 10 });
  });

  it('moves a layer inside a rotated group by the delta as seen on the slide', () => {
    const start = stateWith([shape('a'), group('g', ['a'], { rotation: 90 })]);
    const before = worldCorner(start, 'a');
    const after = run(start, { type: 'moveLayers', moves: [{ id: 'a', dx: 30, dy: 0 }] });
    expectSamePoint(worldCorner(after, 'a'), { x: before.x + 30, y: before.y });
  });

  it('moves a layer inside a flipped group by the delta as seen on the slide', () => {
    const start = stateWith([shape('a'), group('g', ['a'], { flipX: true, rotation: 30 })]);
    const before = worldCorner(start, 'a');
    const after = run(start, { type: 'moveLayers', moves: [{ id: 'a', dx: 30, dy: -10 }] });
    expectSamePoint(worldCorner(after, 'a'), { x: before.x + 30, y: before.y - 10 });
  });

  it('refuses a move that leaves the design range', () => {
    unchanged(stateWith([shape('a')]), { type: 'moveLayers', moves: [{ id: 'a', dx: 200_000, dy: 0 }] });
  });

  it('resizes a layer to the given box', () => {
    const after = run(stateWith([shape('a')]), { type: 'resizeLayer', layerId: 'a', x: 10, y: 20, w: 30, h: 40 });
    expect(layer(after, 'a')).toMatchObject({ x: 10, y: 20, w: 30, h: 40 });
  });

  it('refuses a negative size and skips a locked layer', () => {
    unchanged(stateWith([shape('a')]), { type: 'resizeLayer', layerId: 'a', x: 0, y: 0, w: -1, h: 10 });
    unchanged(stateWith([shape('a', { locked: true })]), { type: 'resizeLayer', layerId: 'a', x: 0, y: 0, w: 1, h: 10 });
  });

  it('scales the children of a resized group with it', () => {
    const start = stateWith([shape('a', { x: 100, y: 100, w: 200, h: 100 }), group('g', ['a'], { x: 0, y: 0, w: 1000, h: 1000 })]);
    const after = run(start, { type: 'resizeLayer', layerId: 'g', x: 0, y: 0, w: 500, h: 2000 });
    expect(layer(after, 'a')).toMatchObject({ x: 50, y: 200, w: 100, h: 200 });
  });

  it.each([
    [90, 90],
    [450, 90],
    [-400, -40],
    [720, 0],
    [270, -90],
    [-270, 90],
    [180, 180],
    [-180, 180],
  ])('rotates to %d and stores %d', (rotation, stored) => {
    const after = run(stateWith([shape('a')]), { type: 'rotateLayers', layerIds: ['a'], rotation });
    expect(layer(after, 'a').rotation).toBe(stored);
  });

  it('skips locked layers when rotating', () => {
    unchanged(stateWith([shape('a', { locked: true })]), { type: 'rotateLayers', layerIds: ['a'], rotation: 10 });
  });

  it('turns the children of a rotated group about the group centre', () => {
    const start = stateWith([shape('a', { rotation: 10 }), group('g', ['a'], { x: 0, y: 0, w: 400, h: 400 })]);
    const corners = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
    const before = corners.map((corner) => worldCorner(start, 'a', corner));
    const after = run(start, { type: 'rotateLayers', layerIds: ['g'], rotation: 35 });
    corners.forEach((corner, index) => {
      expectSamePoint(worldCorner(after, 'a', corner), rotatePoint(before[index] ?? corner, { x: 0, y: 0, width: 400, height: 400 }, 35));
    });
  });

  it('restores the children when a group is rotated and rotated back', () => {
    const start = stateWith([shape('a', { rotation: 10 }), group('inner', ['a'], { rotation: -20 }), group('g', ['inner'], { rotation: 5 })]);
    const turned = run(start, { type: 'rotateLayers', layerIds: ['g'], rotation: 77 });
    const back = run(turned, { type: 'rotateLayers', layerIds: ['g'], rotation: 5 });
    for (const id of ['a', 'inner', 'g']) {
      for (const key of ['x', 'y', 'w', 'h', 'rotation'] as const) expect(layer(back, id)[key]).toBeCloseTo(layer(start, id)[key], 9);
    }
  });

  it.each<[string, LayerPatch, Partial<Layer>]>([
    ['name', { name: 'Hero' }, { name: 'Hero' }],
    ['opacity', { opacity: 0.4 }, { opacity: 0.4 }],
    ['hidden', { hidden: true }, { hidden: true }],
    ['locked', { locked: true }, { locked: true }],
  ])('sets the %s of a layer', (_field, patch, expected) => {
    const after = run(stateWith([shape('a')]), { type: 'setLayerProps', layerIds: ['a'], patch });
    expect(layer(after, 'a')).toMatchObject(expected);
  });

  it('unlocks a locked layer', () => {
    const after = run(stateWith([shape('a', { locked: true })]), { type: 'setLayerProps', layerIds: ['a'], patch: { locked: false } });
    expect(layer(after, 'a').locked).toBe(false);
  });

  const picture = 'b'.repeat(64);
  const common = { name: 'Layer', x: 100, y: 100, w: 200, h: 100, rotation: 0, opacity: 1, locked: false, hidden: false };
  const colours = { base: '#000000', highlight: '#FF0000', accent: '#00FF00' };
  it.each<[Layer['type'], Layer, LayerPatch]>([
    ['text', { ...common, id: 'a', type: 'text', content: { en: 'Hi' }, fontId: 'inter', weight: 700, size: 80, lineHeight: 1.1, letterSpacing: 0, align: 'center', colours, autoFit: false }, { type: 'text', size: 60, colours: { ...colours, base: '#3D5AFE' } }],
    ['device', { ...deviceLayer('a', picture), name: 'Layer' }, { type: 'device', finishId: 'silver', glare: true }],
    ['badge', { ...common, id: 'a', type: 'badge', badgeType: 'rating', value: { en: '4.9' }, label: { en: 'Rating' }, colours: { background: '#000000', foreground: '#FFFFFF' }, variant: 'pill' }, { type: 'badge', colours: { background: '#3D5AFE', foreground: '#FFFFFF' } }],
    ['shape', shape('a'), { type: 'shape', fill: '#00FF00', cornerRadius: 8 }],
    ['element', { ...common, id: 'a', type: 'element', packId: 'core', elementId: 'star' }, { type: 'element', tint: '#3D5AFE' }],
    ['image', imageLayer('a', picture), { type: 'image', fit: 'contain', scale: 1.5 }],
    ['group', group('a', ['child']), { opacity: 0.4 }],
  ])('leaves a locked %s layer unchanged by an edit of its own and shared properties that changes it when unlocked', (_type, target, own) => {
    const start = (locked: boolean): EditorState => {
      const state = stateWith([{ ...target, locked }, shape('child')]);
      return { ...state, project: { ...state.project, assets: [{ sha256: picture, ext: 'png', kind: 'image' }] } };
    };
    const patch: LayerPatch = { ...own, opacity: 0.4, flipX: true, blendMode: 'multiply', shadow: { colour: '#000000', blur: 4, offsetX: 0, offsetY: 2 } };
    const command: Command = { type: 'setLayerProps', layerIds: ['a'], patch };
    expect(layer(run(start(false), command), 'a')).toMatchObject(patch);
    unchanged(start(true), command);
  });

  it('changes only the unlocked layers of a selection that mixes locked and unlocked ones', () => {
    const after = run(stateWith([shape('a', { locked: true }), shape('b')]), { type: 'setLayerProps', layerIds: ['a', 'b'], patch: { opacity: 0.4, flipX: true } });
    expect(layer(after, 'a')).toMatchObject({ opacity: 1, locked: true });
    expect(layer(after, 'a').flipX).toBeUndefined();
    expect(layer(after, 'b')).toMatchObject({ opacity: 0.4, flipX: true });
  });

  it.each<[string, LayerPatch, Partial<Layer>]>([
    ['name', { name: 'Hero' }, { name: 'Hero' }],
    ['hidden', { hidden: true }, { hidden: true }],
    ['locked', { locked: false }, { locked: false }],
  ])('still sets the %s of a locked layer', (_field, patch, expected) => {
    const after = run(stateWith([shape('a', { locked: true })]), { type: 'setLayerProps', layerIds: ['a'], patch });
    expect(layer(after, 'a')).toMatchObject(expected);
  });

  it('leaves a locked layer unchanged by a patch that mixes a field allowed on it with one that is not', () => {
    unchanged(stateWith([shape('a', { locked: true })]), { type: 'setLayerProps', layerIds: ['a'], patch: { name: 'Hero', opacity: 0.4 } });
  });

  it('clears optional fields listed in unset', () => {
    const start = stateWith([shape('a', { shadow: { colour: '#000000', blur: 4, offsetX: 0, offsetY: 2 }, blendMode: 'multiply', cornerRadius: 8 })]);
    const after = run(start, { type: 'setLayerProps', layerIds: ['a'], patch: { type: 'shape' }, unset: ['shadow', 'cornerRadius'] });
    expect(layer(after, 'a')).not.toHaveProperty('shadow');
    expect(layer(after, 'a')).not.toHaveProperty('cornerRadius');
    expect(layer(after, 'a')).toMatchObject({ blendMode: 'multiply' });
  });

  it('does not accept a required field in unset', () => {
    // @ts-expect-error name is required on every layer, so it cannot be unset
    const key: UnsetKey = 'name';
    expect(key).toBe('name');
  });

  it.each([['name'], ['kind'], ['locked'], ['hidden'], ['id'], ['type'], ['x'], ['notAField']])(
    'ignores %s in unset because it is not an optional field of the layer',
    (key) => {
      // A caller without the types can send any string, so the command must check the list itself.
      unchanged(stateWith([shape('a')]), { type: 'setLayerProps', layerIds: ['a'], patch: {}, unset: [key] as unknown as UnsetKey[] });
    },
  );

  it('ignores unset keys that are optional on another layer kind only', () => {
    const start = stateWith([shape('a', { fill: '#112233', cornerRadius: 8 })]);
    const after = run(start, { type: 'setLayerProps', layerIds: ['a'], patch: {}, unset: ['maxLines', 'cornerRadius', 'name'] as unknown as UnsetKey[] });
    expect(layer(after, 'a')).not.toHaveProperty('cornerRadius');
    expect(layer(after, 'a')).toMatchObject({ name: layer(start, 'a').name, fill: '#112233', kind: 'rect' });
  });

  it('changes nothing when the fields to unset are already absent', () => {
    unchanged(stateWith([shape('a')]), { type: 'setLayerProps', layerIds: ['a'], patch: {}, unset: ['shadow'] });
  });

  it.each<[string, LayerPatch]>([
    ['a star with too many points', { type: 'shape', starPoints: 30 }],
    ['a corner radius below zero', { type: 'shape', cornerRadius: -1 }],
    ['an opacity above one', { opacity: 1.5 }],
  ])('refuses a patch that sets %s', (_name, patch) => {
    unchanged(stateWith([shape('a', { kind: 'star' })]), { type: 'setLayerProps', layerIds: ['a'], patch });
  });

  it('applies a type-specific patch only to layers of that type', () => {
    const text: Layer = {
      ...shape('t'),
      type: 'text',
      content: { en: 'Hi' },
      fontId: 'inter',
      weight: 700,
      size: 80,
      lineHeight: 1.1,
      letterSpacing: 0,
      align: 'center',
      colours: { base: '#000000', highlight: '#FF0000', accent: '#00FF00' },
      autoFit: false,
    };
    const after = run(stateWith([shape('a'), text]), { type: 'setLayerProps', layerIds: ['a', 't'], patch: { type: 'shape', fill: '#00FF00' } });
    expect(layer(after, 'a')).toMatchObject({ fill: '#00FF00' });
    expect(layer(after, 't')).toEqual(text);
  });

  it.each<[string, LayerPatch]>([
    ['an empty name', { name: '' }],
    ['an opacity above 1', { opacity: 2 }],
  ])('refuses %s', (_case, patch) => {
    unchanged(stateWith([shape('a')]), { type: 'setLayerProps', layerIds: ['a'], patch });
  });

  it.each<[string, 'forward' | 'front' | number, string[]]>([
    ['forward', 'forward', ['b', 'a', 'c']],
    ['to the front', 'front', ['b', 'c', 'a']],
    ['to index 2', 2, ['b', 'c', 'a']],
  ])('brings a layer %s among its siblings', (_name, to, expected) => {
    expect(ids(run(stateWith([shape('a'), shape('b'), shape('c')]), { type: 'reorderLayer', layerId: 'a', to }))).toEqual(expected);
  });

  it('returns the same state when sending the bottom layer to the back', () => {
    unchanged(stateWith([shape('a'), shape('b')]), { type: 'reorderLayer', layerId: 'a', to: 'back' });
  });

  it('sends a layer to the back', () => {
    expect(ids(run(stateWith([shape('a'), shape('b'), shape('c')]), { type: 'reorderLayer', layerId: 'c', to: 'back' }))).toEqual(['c', 'a', 'b']);
  });

  it('sends a layer backward', () => {
    expect(ids(run(stateWith([shape('a'), shape('b'), shape('c')]), { type: 'reorderLayer', layerId: 'c', to: 'backward' }))).toEqual(['a', 'c', 'b']);
  });

  it('puts the listed layers into the slots they hold, in the order given, and moves no other layer', () => {
    const start = stateWith([shape('a'), shape('x'), shape('b'), shape('y'), shape('c')]);
    expect(ids(run(start, { type: 'permuteLayers', layerIds: ['c', 'a', 'b'] }))).toEqual(['c', 'x', 'a', 'y', 'b']);
  });

  it('keeps each permuted layer in the group that lists it', () => {
    const start = stateWith([shape('a'), group('g', ['a']), shape('b')]);
    const after = run(start, { type: 'permuteLayers', layerIds: ['b', 'a'] });
    expect(ids(after)).toEqual(['b', 'g', 'a']);
    expect(layer(after, 'g')).toMatchObject({ children: ['a'] });
  });

  it.each<[string, string[]]>([
    ['the order they already have', ['a', 'b']],
    ['an id the slide does not have', ['b', 'z']],
    ['an id twice', ['b', 'b']],
  ])('changes nothing for %s', (_name, layerIds) => {
    unchanged(stateWith([shape('a'), shape('b')]), { type: 'permuteLayers', layerIds });
  });

  it('keeps a reorder among the siblings of a group, leaving other layers in place', () => {
    const start = stateWith([shape('a'), shape('x'), shape('b'), group('g', ['a', 'b']), shape('y')]);
    expect(ids(run(start, { type: 'reorderLayer', layerId: 'a', to: 'front' }))).toEqual(['b', 'x', 'a', 'g', 'y']);
  });

  it('groups layers into the bounds of the children, at the top child position, and selects the group', () => {
    const start = stateWith([shape('a', { x: 0, y: 0, w: 100, h: 100 }), shape('z'), shape('b', { x: 300, y: 50, w: 100, h: 200, rotation: 90 }), shape('top')]);
    const after = run(start, { type: 'groupLayers', layerIds: ['b', 'a'], name: 'Group' });
    const created = layersOf(after)[3];
    expect(ids(after)).toEqual(['a', 'z', 'b', created?.id, 'top']);
    expect(created).toMatchObject({ type: 'group', name: 'Group', x: 0, y: 0, w: 450, h: 200, rotation: 0, children: ['a', 'b'] });
    expect(after.selection).toEqual([created?.id]);
  });

  it('keeps a new group inside the group its children came from', () => {
    const after = run(stateWith([shape('a'), shape('b'), group('g', ['a', 'b'])]), { type: 'groupLayers', layerIds: ['a'], name: 'Inner' });
    const inner = layersOf(after).find((candidate) => candidate.name === 'Inner');
    expect(layer(after, 'g')).toMatchObject({ children: ['b', inner?.id] });
  });

  it('refuses to group layers that sit in different groups', () => {
    unchanged(stateWith([shape('a'), shape('b'), group('g', ['a'])]), { type: 'groupLayers', layerIds: ['a', 'b'], name: 'G' });
  });

  it('ungroups a rotated group without moving its children on the slide, and selects them', () => {
    const start = stateWith([shape('a', { rotation: 10 }), shape('b'), group('inner', ['b'], { rotation: 20 }), group('g', ['a', 'inner'], { x: 0, y: 0, w: 400, h: 300, rotation: 30 })]);
    const corners = ['a', 'b'].map((id) => worldCorner(start, id, { x: 1, y: 0 }));
    const after = run(start, { type: 'ungroupLayer', layerId: 'g' });
    expect(ids(after)).toEqual(['a', 'b', 'inner']);
    expect(layer(after, 'a').rotation).toBeCloseTo(40, 9);
    ['a', 'b'].forEach((id, index) => { expectSamePoint(worldCorner(after, id, { x: 1, y: 0 }), corners[index] ?? { x: 0, y: 0 }); });
    expect(after.selection).toEqual(['a', 'inner']);
  });

  it('ungroups a flipped group so each child keeps its place and mirror image on the slide', () => {
    const start = stateWith([shape('a', { rotation: 10, flipY: true }), shape('b', { x: 300, rotation: -25 }), group('g', ['a', 'b'], { x: 0, y: 0, w: 500, h: 300, rotation: 30, flipX: true })]);
    const corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
    const before = ['a', 'b'].map((id) => corners.map((corner) => worldCorner(start, id, corner)));
    const after = run(start, { type: 'ungroupLayer', layerId: 'g' });
    expect(layer(after, 'a')).toMatchObject({ flipX: true, flipY: true });
    expect(layer(after, 'b')).toMatchObject({ flipX: true });
    ['a', 'b'].forEach((id, index) => {
      corners.forEach((corner, at) => { expectSamePoint(worldCorner(after, id, corner), before[index]?.[at] ?? corner); });
    });
  });

  describe('group fit', () => {
    const tilted = (): EditorState =>
      stateWith([shape('a', { x: 100, y: 100, w: 200, h: 100, rotation: 10 }), shape('b', { x: 400, y: 300, w: 100, h: 150 }), group('g', ['a', 'b'], { x: 0, y: 0, w: 800, h: 600, rotation: 37 })]);
    const corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }];
    // Where the engine would draw a child box under the group as it stood before the command.
    const drawnUnder = (target: Layer, under: Layer): Point[] =>
      corners.map((corner) => rotatePoint(rotatePoint({ x: target.x + corner.x * target.w, y: target.y + corner.y * target.h }, box(target), target.rotation), box(under), under.rotation));
    const expectFitted = (state: EditorState): void => {
      const g = layer(state, 'g');
      if (g.type !== 'group') throw new Error('not a group');
      const points = g.children.flatMap((id) => {
        const child = layer(state, id);
        return corners.map((corner) => rotatePoint({ x: child.x + corner.x * child.w, y: child.y + corner.y * child.h }, box(child), child.rotation));
      });
      expect(g.x).toBeCloseTo(Math.min(...points.map((point) => point.x)), 9);
      expect(g.y).toBeCloseTo(Math.min(...points.map((point) => point.y)), 9);
      expect(g.x + g.w).toBeCloseTo(Math.max(...points.map((point) => point.x)), 9);
      expect(g.y + g.h).toBeCloseTo(Math.max(...points.map((point) => point.y)), 9);
    };

    it('refits a rotated group to a moved child without moving any child on the slide', () => {
      const start = tilted();
      const expected = {
        a: drawnUnder(layer(start, 'a'), layer(start, 'g')).map((point) => ({ x: point.x + 25, y: point.y - 40 })),
        b: drawnUnder(layer(start, 'b'), layer(start, 'g')),
      };
      const after = run(start, { type: 'moveLayers', moves: [{ id: 'a', dx: 25, dy: -40 }] });
      expectFitted(after);
      for (const id of ['a', 'b'] as const) corners.forEach((corner, index) => { expectSamePoint(worldCorner(after, id, corner), expected[id][index] ?? corner); });
    });

    it('refits a rotated group to a resized child without moving any child on the slide', () => {
      const start = tilted();
      const resized = { ...layer(start, 'b'), x: 380, y: 280, w: 300, h: 50 };
      const expected = { a: drawnUnder(layer(start, 'a'), layer(start, 'g')), b: drawnUnder(resized, layer(start, 'g')) };
      const after = run(start, { type: 'resizeLayer', layerId: 'b', x: 380, y: 280, w: 300, h: 50 });
      expectFitted(after);
      for (const id of ['a', 'b'] as const) corners.forEach((corner, index) => { expectSamePoint(worldCorner(after, id, corner), expected[id][index] ?? corner); });
    });

    it('refits a flipped group to a moved child without moving any child on the slide', () => {
      const start = stateWith([shape('a', { rotation: 10 }), shape('b', { x: 400, y: 300, w: 100, h: 150 }), group('g', ['a', 'b'], { x: 0, y: 0, w: 800, h: 600, rotation: 37, flipY: true })]);
      const before = worldCorner(start, 'b', { x: 1, y: 1 });
      const after = run(start, { type: 'moveLayers', moves: [{ id: 'a', dx: 25, dy: -40 }] });
      expect(layer(after, 'g')).not.toMatchObject({ x: 0, y: 0, w: 800, h: 600 });
      expectSamePoint(worldCorner(after, 'b', { x: 1, y: 1 }), before);
    });

    it('refits an unrotated group without changing its children', () => {
      const after = run(stateWith([shape('a'), shape('b', { x: 400 }), group('g', ['a', 'b'])]), { type: 'deleteLayers', layerIds: ['b'] });
      expect(layer(after, 'g')).toMatchObject({ x: 100, y: 100, w: 200, h: 100 });
      expect(layer(after, 'a')).toEqual(shape('a'));
    });

    it('refits nested groups from the inside out', () => {
      const start = stateWith([shape('a', { x: 0, y: 0, w: 100, h: 100 }), shape('b', { x: 200, y: 0, w: 100, h: 100 }), group('inner', ['a', 'b'], { x: 0, y: 0, w: 300, h: 100 }), shape('c', { x: 0, y: 200, w: 100, h: 100 }), group('outer', ['inner', 'c'], { x: 0, y: 0, w: 300, h: 300 })]);
      const after = run(start, { type: 'moveLayers', moves: [{ id: 'b', dx: 500, dy: 0 }] });
      expect(layer(after, 'inner')).toMatchObject({ x: 0, y: 0, w: 800, h: 100 });
      expect(layer(after, 'outer')).toMatchObject({ x: 0, y: 0, w: 800, h: 300 });
    });
  });

  it('copies layers to another slide with new ids, remapping group children', () => {
    const start = stateWith([shape('a'), group('g', ['a'])], [shape('other')]);
    const after = run(start, { type: 'copyLayersToSlide', layerIds: ['g'], slideId: 'slide-1' });
    expect(layersOf(after, 0)).toBe(layersOf(start, 0));
    const [other, child, copy] = layersOf(after, 1);
    expect(other?.id).toBe('other');
    expect(copy).toMatchObject({ type: 'group', children: [child?.id] });
    expect([child?.id, copy?.id]).not.toContain('a');
    expect([child?.id, copy?.id]).not.toContain('g');
  });

  it('copies a layer that uses an asset, sharing the asset by hash', () => {
    const hash = 'a'.repeat(64);
    const project: Project = { ...projectWith([{ ...shape('i'), type: 'image', asset: hash, fit: 'cover' }], []), assets: [{ sha256: hash, ext: 'png', kind: 'image' }] };
    const after = run(createEditorState(project), { type: 'copyLayersToSlide', layerIds: ['i'], slideId: 'slide-1' });
    expect(layersOf(after, 1)[0]).toMatchObject({ type: 'image', asset: hash });
    expect(after.project.assets).toBe(project.assets);
  });

  it('copies a layer out of a rotated group to the same place on the slide', () => {
    const start = stateWith([shape('a'), group('g', ['a'], { rotation: 45 })], []);
    const after = run(start, { type: 'copyLayersToSlide', layerIds: ['a'], slideId: 'slide-1' });
    const copy = layersOf(after, 1)[0];
    expect(copy?.rotation).toBeCloseTo(45, 9);
    const onSlide = createEditorState({ ...after.project, slides: [after.project.slides[1] ?? { ...after.project.slides[0], layers: [] }] } as Project);
    expectSamePoint(worldCorner(onSlide, copy?.id ?? ''), worldCorner(start, 'a'));
  });
});

  describe('moveLayer', () => {
    it.each<[string, string | null, number, string[]]>([
      ['to the top of the slide', null, 2, ['b', 'c', 'a']],
      ['between two layers', null, 1, ['b', 'a', 'c']],
      ['past the end, clamped to the top', null, 9, ['b', 'c', 'a']],
    ])('moves a layer %s', (_name, parentId, index, order) => {
      const after = run(stateWith([shape('a'), shape('b'), shape('c')]), { type: 'moveLayer', layerId: 'a', parentId, index });
      expect(ids(after)).toEqual(order);
    });

    it('moves a layer into a rotated group at the given place without moving it on the slide', () => {
      const start = stateWith([shape('a', { x: 600, y: 40 }), shape('b'), shape('c', { x: 300 }), group('g', ['b', 'c'], { rotation: 30 })]);
      const before = [worldCorner(start, 'a'), worldCorner(start, 'a', { x: 1, y: 1 })];
      const after = run(start, { type: 'moveLayer', layerId: 'a', parentId: 'g', index: 1 });
      const moved = layersOf(after).filter((candidate) => ['a', 'b', 'c'].includes(candidate.id)).map((candidate) => candidate.id);
      expect(moved).toEqual(['b', 'a', 'c']);
      expect(layer(after, 'g')).toMatchObject({ children: expect.arrayContaining(['a', 'b', 'c']) as string[] });
      expectSamePoint(worldCorner(after, 'a'), before[0] ?? { x: 0, y: 0 });
      expectSamePoint(worldCorner(after, 'a', { x: 1, y: 1 }), before[1] ?? { x: 0, y: 0 });
    });

    it('moves a layer out of a rotated group to the slide without moving it, and drops the group left empty', () => {
      const start = stateWith([shape('x'), shape('a'), group('g', ['a'], { rotation: 45 })]);
      const corner = worldCorner(start, 'a');
      const after = run(start, { type: 'moveLayer', layerId: 'a', parentId: null, index: 0 });
      expect(ids(after)).toEqual(['a', 'x']);
      expectSamePoint(worldCorner(after, 'a'), corner);
    });

    it.each([
      ['into a flipped group', 'g'],
      ['out of a flipped group', null],
    ])('moves a layer %s without changing how it looks on the slide', (_name, parentId) => {
      const start = stateWith([shape('a', { x: 600, y: 40, rotation: 20 }), shape('b'), group('g', parentId === null ? ['a', 'b'] : ['b'], { rotation: 30, flipX: true })]);
      const corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
      const before = corners.map((corner) => worldCorner(start, 'a', corner));
      const after = run(start, { type: 'moveLayer', layerId: 'a', parentId, index: 0 });
      corners.forEach((corner, at) => { expectSamePoint(worldCorner(after, 'a', corner), before[at] ?? corner); });
    });

    it.each([
      ['into itself', 'g'],
      ['into a group it holds', 'inner'],
      ['into a layer that is not a group', 'a'],
      ['into a group that does not exist', 'nope'],
    ])('refuses to move a group %s', (_name, parentId) => {
      unchanged(stateWith([shape('a'), group('inner', ['a']), group('g', ['inner'])]), { type: 'moveLayer', layerId: 'g', parentId, index: 0 });
    });

    it('changes nothing when the layer is already in that place', () => {
      unchanged(stateWith([shape('a'), shape('b')]), { type: 'moveLayer', layerId: 'b', parentId: null, index: 1 });
    });
  });

  describe('pasteLayers', () => {
    it('adds the layers on top of the current slide under new ids, remapping group children, and selects the top-level copies', () => {
      const start = stateWith([shape('x')]);
      const after = run(start, { type: 'pasteLayers', layers: [shape('a'), group('g', ['a']), shape('b')] });
      const added = layersOf(after).slice(1);
      expect(added).toHaveLength(3);
      expect(added.map((candidate) => candidate.id)).not.toContain('a');
      const pastedGroup = added[1];
      expect(pastedGroup?.type === 'group' && pastedGroup.children).toEqual([added[0]?.id]);
      expect(after.selection).toEqual([pastedGroup?.id, added[2]?.id]);
    });

    it('refuses layers that point at an asset the project does not hold', () => {
      unchanged(stateWith([]), { type: 'pasteLayers', layers: [{ ...shape('i'), type: 'image', asset: 'b'.repeat(64), fit: 'cover' }] });
    });

    it('changes nothing for an empty list', () => {
      unchanged(stateWith([]), { type: 'pasteLayers', layers: [] });
    });
  });

describe('slide commands', () => {
  const three = (): EditorState => stateWith([shape('a')], [shape('b')], [shape('c')]);

  it('adds a blank slide after the current one and makes it current', () => {
    const after = run(three(), { type: 'addSlide', name: 'New' });
    const added = after.project.slides[1];
    expect(after.project.slides.map((slide) => slide.id)).toEqual(['slide-0', added?.id, 'slide-1', 'slide-2']);
    expect(added).toMatchObject({ name: 'New', layers: [], groupId: after.sizeGroupId });
    expect(after.slideId).toBe(added?.id);
  });

  it('refuses a slide past the limit of 200', () => {
    unchanged(stateWith(...Array.from({ length: 200 }, (): Layer[] => [])), { type: 'addSlide', name: 'New' });
  });

  it('duplicates a slide with new ids for the slide and every layer, remapping group children', () => {
    const start = stateWith([shape('a'), group('g', ['a'])], []);
    const after = run(start, { type: 'duplicateSlide', slideId: 'slide-0', name: 'Slide 1 copy' });
    const copy = after.project.slides[1];
    expect(after.slideId).toBe(copy?.id);
    expect(copy?.name).toBe('Slide 1 copy');
    expect(copy?.id).not.toBe('slide-0');
    const [child, copiedGroup] = copy?.layers ?? [];
    expect(copiedGroup).toMatchObject({ type: 'group', children: [child?.id] });
    expect([child?.id, copiedGroup?.id]).not.toContain('a');
    expect([child?.id, copiedGroup?.id]).not.toContain('g');
  });

  it.each([
    ['the next slide', 'slide-1', 'slide-2'],
    ['the previous slide when it was last', 'slide-2', 'slide-1'],
  ])('moves the current slide to %s after deleting it', (_name, current, expected) => {
    const start = applyCommand(three(), { type: 'setCurrentSlide', slideId: current }, deps());
    const after = run(start, { type: 'deleteSlide', slideId: current });
    expect(after.project.slides).toHaveLength(2);
    expect(after.slideId).toBe(expected);
  });

  it('never deletes the last slide of a size group', () => {
    unchanged(stateWith([shape('a')]), { type: 'deleteSlide', slideId: 'slide-0' });
  });

  it('reorders, renames and annotates slides', () => {
    expect(run(three(), { type: 'reorderSlide', slideId: 'slide-0', index: 2 }).project.slides.map((slide) => slide.id)).toEqual(['slide-1', 'slide-2', 'slide-0']);
    expect(run(three(), { type: 'renameSlide', slideId: 'slide-1', name: 'Intro' }).project.slides[1]?.name).toBe('Intro');
    expect(run(three(), { type: 'setSlideNotes', slideId: 'slide-1', notes: 'Say hi' }).project.slides[1]?.notes).toBe('Say hi');
  });

  it('hands each slide the panorama part of its new place after a reorder', () => {
    const state = three();
    const background = { type: 'panorama', panoramaId: 'pano' } as const;
    const panned = { ...state, project: { ...state.project, panoramas: [{ id: 'pano', background: { type: 'solid', colour: '#336699' } }], slides: state.project.slides.map((slide) => ({ ...slide, background })) } } satisfies EditorState;
    const after = run(panned, { type: 'reorderSlide', slideId: 'slide-0', index: 2 });
    const moved = after.project.slides.find((slide) => slide.id === 'slide-0');
    if (!moved) throw new Error('missing slide');
    expect(panoramaStrip(after.project, moved, 'pano').index).toBe(2);
  });

  it('clears slide notes set to an empty string', () => {
    const noted = run(three(), { type: 'setSlideNotes', slideId: 'slide-1', notes: 'Say hi' });
    expect(run(noted, { type: 'setSlideNotes', slideId: 'slide-1', notes: '' }).project.slides[1]).not.toHaveProperty('notes');
  });

  it('renames the project as one undo step', () => {
    const after = run(three(), { type: 'renameProject', name: 'Habit tracker' });
    expect(after.project.name).toBe('Habit tracker');
    expect(after.dirty).toBe(true);
  });

  it.each([[''], ['x'.repeat(201)]])('refuses a project name of length %#', (name) => {
    unchanged(three(), { type: 'renameProject', name });
  });

  it('changes nothing when the project name is the same', () => {
    const start = three();
    unchanged(start, { type: 'renameProject', name: start.project.name });
  });

  it('refuses an empty slide name', () => {
    unchanged(three(), { type: 'renameSlide', slideId: 'slide-1', name: '' });
  });

  it('sets a slide background and refuses one that points at a missing panorama', () => {
    const after = run(three(), { type: 'setSlideBackground', slideId: 'slide-1', background: { type: 'solid', colour: '#123456' } });
    expect(after.project.slides[1]?.background).toEqual({ type: 'solid', colour: '#123456' });
    unchanged(three(), { type: 'setSlideBackground', slideId: 'slide-1', background: { type: 'panorama', panoramaId: 'missing' } });
  });

  it('refuses a background outside its field ranges', () => {
    const glow = { colour: '#FFFFFF', x: 0.5, y: 0.5, radius: 0.5, opacity: 1 };
    unchanged(three(), { type: 'setSlideBackground', slideId: 'slide-1', background: { type: 'mesh', base: '#000000', glows: Array.from({ length: 6 }, () => glow) } });
    unchanged(three(), { type: 'setSlideBackground', slideId: 'slide-1', background: { type: 'solid', colour: '#000000', grain: 1.5 } });
  });
});

describe('background and panorama commands', () => {
  const sea: PanoramaFill = { type: 'gradient', kind: 'linear', angle: 90, stops: [{ colour: '#003366', position: 0 }, { colour: '#66CCFF', position: 1 }] };
  const four = (): EditorState => stateWith([], [], [], []);
  // One id source per test, so panoramas made in later steps never reuse an earlier id.
  let editorDeps = deps();
  beforeEach(() => {
    editorDeps = deps();
  });
  const step = (state: EditorState, command: Command): EditorState => run(state, command, editorDeps);
  const backgrounds = (state: EditorState) => state.project.slides.map((slide) => slide.background);
  const panoramaOf = (state: EditorState, index: number): string | undefined => {
    const background = state.project.slides[index]?.background;
    return background?.type === 'panorama' ? background.panoramaId : undefined;
  };
  const strip = (state: EditorState, index: number) => {
    const slide = state.project.slides[index];
    const id = panoramaOf(state, index);
    if (!slide || id === undefined) return null;
    const { index: at, slides } = panoramaStrip(state.project, slide, id);
    return { at, count: slides.length };
  };
  const panoramic = (slideIds: string[] = ['slide-0', 'slide-1', 'slide-2']): EditorState => step(four(), { type: 'createPanorama', slideIds, background: sea });

  it('sets one fill on every listed slide as one undo step', () => {
    const after = step(four(), { type: 'setSlidesBackground', slideIds: ['slide-1', 'slide-3'], background: { type: 'solid', colour: '#123456' } });
    expect(backgrounds(after).map((background) => background.type === 'solid' && background.colour)).toEqual(['#FFFFFF', '#123456', '#FFFFFF', '#123456']);
  });

  it('refuses a fill for no slide, a missing slide or a fill out of range', () => {
    unchanged(four(), { type: 'setSlidesBackground', slideIds: [], background: sea });
    unchanged(four(), { type: 'setSlidesBackground', slideIds: ['missing'], background: sea });
    unchanged(four(), { type: 'setSlidesBackground', slideIds: ['slide-0'], background: { ...sea, angle: 400 } });
    // The same fill object again changes nothing and leaves no undo step.
    const set = step(four(), { type: 'setSlidesBackground', slideIds: ['slide-0'], background: sea });
    unchanged(set, { type: 'setSlidesBackground', slideIds: ['slide-0'], background: sea });
  });

  it('joins neighbouring slides into one panorama that holds the fill once', () => {
    const after = panoramic(['slide-2', 'slide-1']);
    expect(after.project.panoramas).toEqual([{ id: panoramaOf(after, 1), background: sea }]);
    expect(panoramaOf(after, 2)).toBe(panoramaOf(after, 1));
    expect([panoramaOf(after, 0), panoramaOf(after, 3)]).toEqual([undefined, undefined]);
    expect([strip(after, 1), strip(after, 2)]).toEqual([{ at: 0, count: 2 }, { at: 1, count: 2 }]);
  });

  it('refuses a panorama of one slide, of slides with a gap, or of slides from two size groups', () => {
    unchanged(four(), { type: 'createPanorama', slideIds: ['slide-1'], background: sea });
    unchanged(four(), { type: 'createPanorama', slideIds: ['slide-0', 'slide-2'], background: sea });
    const start = four();
    const other = { ...start, project: { ...start.project, sizeGroups: [...start.project.sizeGroups, { id: 'tablet', label: 'Tablet', designSpace: { width: 100, height: 100 }, targetSizeIds: ['ipad-13'] }], slides: start.project.slides.map((slide, index) => (index === 1 ? { ...slide, groupId: 'tablet' } : slide)) } };
    unchanged(other, { type: 'createPanorama', slideIds: ['slide-0', 'slide-1'], background: sea });
  });

  it('changes the fill of the whole panorama', () => {
    const start = panoramic();
    const after = step(start, { type: 'setPanoramaBackground', panoramaId: panoramaOf(start, 0) ?? '', background: { type: 'solid', colour: '#ABCDEF' } });
    expect(after.project.panoramas[0]?.background).toEqual({ type: 'solid', colour: '#ABCDEF' });
    expect(backgrounds(after)).toEqual(backgrounds(start));
  });

  it('gives a slide removed from a panorama its own copy of the fill and keeps the others joined', () => {
    const after = step(panoramic(), { type: 'leavePanorama', slideId: 'slide-0' });
    expect(after.project.slides[0]?.background).toEqual(sea);
    expect([strip(after, 1), strip(after, 2)]).toEqual([{ at: 0, count: 2 }, { at: 1, count: 2 }]);
  });

  it('turns a panorama with one slide left into a plain background', () => {
    const after = step(panoramic(['slide-0', 'slide-1']), { type: 'leavePanorama', slideId: 'slide-1' });
    expect(backgrounds(after).slice(0, 2)).toEqual([sea, sea]);
    expect(after.project.panoramas).toEqual([]);
  });

  it('ends a panorama whose slides all get another fill', () => {
    const after = step(panoramic(), { type: 'setSlidesBackground', slideIds: ['slide-0', 'slide-1', 'slide-2', 'slide-3'], background: { type: 'solid', colour: '#000000' } });
    expect(after.project.panoramas).toEqual([]);
  });

  it('keeps the rest of a panorama joined when one of its slides is deleted, and ends it at one slide', () => {
    const fewer = step(panoramic(), { type: 'deleteSlide', slideId: 'slide-1' });
    expect([strip(fewer, 0), strip(fewer, 1)]).toEqual([{ at: 0, count: 2 }, { at: 1, count: 2 }]);
    const last = step(fewer, { type: 'deleteSlide', slideId: 'slide-0' });
    expect(last.project.slides[0]?.background).toEqual(sea);
    expect(last.project.panoramas).toEqual([]);
  });

  it('lets the copy of a panorama slide join the panorama beside its original', () => {
    const after = step(panoramic(), { type: 'duplicateSlide', slideId: 'slide-1', name: 'Copy' });
    expect([0, 1, 2, 3].map((index) => strip(after, index))).toEqual([0, 1, 2, 3].map((at) => ({ at, count: 4 })));
  });

  it('splits a panorama that a move breaks apart, giving each run of slides its own panorama and a lone slide its own fill', () => {
    // slide-0 moves to the end: slides 1 and 2 stay joined, slide-0 stands alone after the plain slide-3.
    const moved = step(panoramic(), { type: 'reorderSlide', slideId: 'slide-0', index: 3 });
    expect(moved.project.slides.map((slide) => slide.id)).toEqual(['slide-1', 'slide-2', 'slide-3', 'slide-0']);
    expect([strip(moved, 0), strip(moved, 1)]).toEqual([{ at: 0, count: 2 }, { at: 1, count: 2 }]);
    expect(moved.project.slides[3]?.background).toEqual(sea);
    // A plain slide moved into the middle of four: two runs of two, each its own panorama with the same fill.
    const wide = step(four(), { type: 'createPanorama', slideIds: ['slide-0', 'slide-1', 'slide-2', 'slide-3'], background: sea });
    const added = step(wide, { type: 'addSlide', name: 'Plain' });
    const split = step(added, { type: 'reorderSlide', slideId: added.slideId, index: 2 });
    expect(split.project.panoramas).toHaveLength(2);
    expect(split.project.panoramas.map((panorama) => panorama.background)).toEqual([sea, sea]);
    expect([0, 1, 3, 4].map((index) => strip(split, index))).toEqual([{ at: 0, count: 2 }, { at: 1, count: 2 }, { at: 0, count: 2 }, { at: 1, count: 2 }]);
  });

  it('gives every slide its own copy of a fill in one step, ending the panorama they shared', () => {
    const after = step(panoramic(), { type: 'setSlidesBackground', slideIds: ['slide-0', 'slide-1', 'slide-2', 'slide-3'], background: sea });
    expect(after.project.panoramas).toEqual([]);
    expect(backgrounds(after)).toEqual([sea, sea, sea, sea]);
  });

  it('puts the slides in a new order as one step, keeping a panorama moved as a block joined', () => {
    const start = panoramic(['slide-1', 'slide-2']);
    const after = step(start, { type: 'setSlideOrder', slideIds: ['slide-1', 'slide-2', 'slide-0', 'slide-3'] });
    expect(after.project.slides.map((slide) => slide.id)).toEqual(['slide-1', 'slide-2', 'slide-0', 'slide-3']);
    expect(after.project.panoramas).toEqual(start.project.panoramas);
    expect([strip(after, 0), strip(after, 1)]).toEqual([{ at: 0, count: 2 }, { at: 1, count: 2 }]);
  });

  it('reverses the whole order in one step', () => {
    const after = step(four(), { type: 'setSlideOrder', slideIds: ['slide-3', 'slide-2', 'slide-1', 'slide-0'] });
    expect(after.project.slides.map((slide) => slide.id)).toEqual(['slide-3', 'slide-2', 'slide-1', 'slide-0']);
  });

  it('refuses an order that is not the slides of the project', () => {
    unchanged(four(), { type: 'setSlideOrder', slideIds: ['slide-0', 'slide-1', 'slide-2'] });
    unchanged(four(), { type: 'setSlideOrder', slideIds: ['slide-0', 'slide-1', 'slide-2', 'slide-2'] });
    unchanged(four(), { type: 'setSlideOrder', slideIds: ['slide-0', 'slide-1', 'slide-2', 'slide-3'] });
  });

  it('moves slides out of an older panorama into a new one, ending the older one when one slide is left', () => {
    const start = panoramic(['slide-0', 'slide-1']);
    const after = step(start, { type: 'createPanorama', slideIds: ['slide-1', 'slide-2'], background: { type: 'solid', colour: '#00FF00' } });
    expect(after.project.panoramas).toHaveLength(1);
    expect(after.project.slides[0]?.background).toEqual(sea);
    expect([strip(after, 1), strip(after, 2)]).toEqual([{ at: 0, count: 2 }, { at: 1, count: 2 }]);
  });
});

describe('selection and view commands', () => {
  const start = (): EditorState => stateWith([shape('a'), shape('b', { hidden: true }), shape('c'), group('g', ['c'])], [shape('d')]);
  const apply = (state: EditorState, command: Command): EditorState => applyCommand(state, command, deps());

  it('selects, adds to and toggles the selection in selection order', () => {
    const selected = apply(start(), { type: 'select', layerIds: ['c', 'a'] });
    expect(selected.selection).toEqual(['c', 'a']);
    expect(apply(selected, { type: 'addToSelection', layerIds: ['a', 'b'] }).selection).toEqual(['c', 'a', 'b']);
    expect(apply(selected, { type: 'toggleSelection', layerId: 'c' }).selection).toEqual(['a']);
    expect(apply(selected, { type: 'toggleSelection', layerId: 'g' }).selection).toEqual(['c', 'a', 'g']);
    expect(apply(selected, { type: 'clearSelection' }).selection).toEqual([]);
  });

  it('selects a hidden layer when asked by id', () => {
    expect(apply(start(), { type: 'select', layerIds: ['b'] }).selection).toEqual(['b']);
  });

  it('ignores ids that are not on the current slide', () => {
    expect(apply(start(), { type: 'select', layerIds: ['d', 'a'] }).selection).toEqual(['a']);
  });

  it('selects every visible top-level layer of the slide', () => {
    expect(apply(start(), { type: 'selectAll' }).selection).toEqual(['a', 'g']);
  });

  it('returns the same state when the selection does not change', () => {
    const selected = apply(start(), { type: 'select', layerIds: ['a'] });
    expect(apply(selected, { type: 'select', layerIds: ['a'] })).toBe(selected);
  });

  it('clears the selection when the current slide changes', () => {
    const after = apply(apply(start(), { type: 'select', layerIds: ['a'] }), { type: 'setCurrentSlide', slideId: 'slide-1' });
    expect(after).toMatchObject({ slideId: 'slide-1', selection: [] });
  });

  it('sets a locale the project has and ignores one it does not', () => {
    const withFrench: Project = { ...projectWith([]), locales: [{ code: 'en', label: 'English', dir: 'ltr', isDefault: true }, { code: 'fr', label: 'Français', dir: 'ltr', isDefault: false }] };
    const state = createEditorState(withFrench);
    expect(state.locale).toBe('en');
    expect(apply(state, { type: 'setLocale', code: 'fr' }).locale).toBe('fr');
    expect(apply(state, { type: 'setLocale', code: 'de' })).toBe(state);
  });

  it('adds a size group with one blank slide and switches to it', () => {
    const start = stateWith([shape('a')]);
    const after = run(start, { type: 'addSizeGroup', group: { label: 'Tablet', designSpace: { width: 2048, height: 2732 }, targetSizeIds: ['ipad-13'] }, slideName: 'Slide 1' });
    const added = after.project.sizeGroups.at(-1);
    expect(after.project.sizeGroups).toHaveLength(2);
    expect(added).toMatchObject({ label: 'Tablet', designSpace: { width: 2048, height: 2732 } });
    expect(after.project.slides.at(-1)).toMatchObject({ groupId: added?.id, name: 'Slide 1', layers: [] });
    expect(after).toMatchObject({ sizeGroupId: added?.id, slideId: after.project.slides.at(-1)?.id, selection: [] });
  });

  it('refuses a size group with a store size the app does not know', () => {
    unchanged(stateWith([]), { type: 'addSizeGroup', group: { label: 'Odd', designSpace: { width: 10, height: 10 }, targetSizeIds: ['no-such-size'] }, slideName: 'Slide 1' });
  });

  it('switches size group to its first slide', () => {
    const base = projectWith([shape('a')], [shape('b')]);
    const tablet = { id: 'tablet', label: 'Tablet', designSpace: { width: 2048, height: 2732 }, targetSizeIds: ['ipad-13'] };
    const project: Project = { ...base, sizeGroups: [...base.sizeGroups, tablet], slides: [...base.slides, { ...(base.slides[0] ?? ({} as never)), id: 'tab-0', groupId: 'tablet', layers: [] }] };
    const after = apply(createEditorState(project), { type: 'setSizeGroup', groupId: 'tablet' });
    expect(after).toMatchObject({ sizeGroupId: 'tablet', slideId: 'tab-0', selection: [] });
  });
});

describe('asset commands', () => {
  const photo = 'a'.repeat(64);
  const screen = 'b'.repeat(64);
  const asset = (sha256: string): Asset => ({ sha256, ext: 'png', kind: 'image', width: 1290, height: 2796 });
  const withAssets = (state: EditorState, ...hashes: string[]): EditorState => ({ ...state, project: { ...state.project, assets: hashes.map(asset) } });

  it('adds an image asset to the project', () => {
    const after = run(stateWith([]), { type: 'addAsset', asset: asset(photo) });
    expect(after.project.assets).toEqual([asset(photo)]);
  });

  it.each<[string, Asset]>([
    ['an asset the project already has', asset(photo)],
    ['a hash that is not lowercase hex SHA-256', asset('A'.repeat(64))],
    ['a font', { ...asset(photo), kind: 'font', ext: 'ttf' }],
    ['an SVG image, which the editor cannot draw', { ...asset('b'.repeat(64)), ext: 'svg' }],
    ['an asset without a pixel size', { sha256: photo, ext: 'png', kind: 'image' }],
    ['an asset of fractional width', { ...asset(photo), width: 10.5 }],
  ])('refuses %s', (_name, added) => {
    unchanged(withAssets(stateWith([]), photo), { type: 'addAsset', asset: added });
  });

  it('lets a slide use an asset once the project has it', () => {
    const background = { type: 'image', asset: photo, blur: 0, darken: 0, position: { x: 0.5, y: 0.5 }, scale: 1 } as const;
    const state = stateWith([]);
    const slideId = state.project.slides[0]?.id ?? '';
    unchanged(state, { type: 'setSlideBackground', slideId, background });
    const added = run(state, { type: 'addAsset', asset: asset(photo) });
    expect(run(added, { type: 'setSlideBackground', slideId, background }).project.slides[0]?.background).toEqual(background);
  });

  it('removes an asset and every use of it in one undo step, and leaves other assets alone', () => {
    const start = withAssets(stateWith([imageLayer('photo', photo, { locked: true }), group('g', ['inside']), imageLayer('inside', photo), deviceLayer('phone', photo), imageLayer('other', screen)], []), photo, screen);
    const project: Project = {
      ...start.project,
      slides: start.project.slides.map((slide, index) =>
        index === 1 ? { ...slide, background: { type: 'image', asset: photo, blur: 4, darken: 0.2, position: { x: 0.5, y: 0.5 }, scale: 1 } } : slide,
      ),
    };
    const after = run({ ...start, project }, { type: 'removeAsset', sha256: photo });
    expect(after.project.assets).toEqual([asset(screen)]);
    expect(ids(after)).toEqual(['phone', 'other']);
    expect(layer(after, 'phone')).toMatchObject({ screenshotAsset: null });
    expect(after.project.slides[1]?.background).toEqual({ type: 'solid', colour: '#FFFFFF' });
  });

  it('clears a panorama image and the brand icon when their asset is removed', () => {
    const start = withAssets(stateWith([]), photo);
    const project: Project = {
      ...start.project,
      brand: { name: 'Brand', icon: photo, palette: [], fontIds: [] },
      panoramas: [{ id: 'pano', background: { type: 'image', asset: photo, blur: 0, darken: 0, position: { x: 0, y: 0 }, scale: 1 } }],
    };
    const after = run({ ...start, project }, { type: 'removeAsset', sha256: photo });
    expect(after.project.panoramas).toEqual([{ id: 'pano', background: { type: 'solid', colour: '#FFFFFF' } }]);
    expect(after.project.brand).toEqual({ name: 'Brand', palette: [], fontIds: [] });
  });

  it('replaces an asset wherever it is shown, locked and grouped layers too, and keeps it in the library', () => {
    const fill = { type: 'image', asset: photo, blur: 4, darken: 0.2, position: { x: 0.2, y: 0.5 }, scale: 1.5 } as const;
    const start = withAssets(stateWith([imageLayer('photo', photo, { locked: true }), group('g', ['inside']), imageLayer('inside', photo), deviceLayer('phone', photo), imageLayer('other', screen)], [], [shape('plain')]), photo, screen);
    const project: Project = {
      ...start.project,
      brand: { name: 'Brand', icon: photo, palette: [], fontIds: [] },
      slides: start.project.slides.map((slide, index) => (index === 1 ? { ...slide, background: fill } : slide)),
      panoramas: [{ id: 'pano', background: fill }],
    };
    const fresh = asset('c'.repeat(64));
    const after = run({ ...start, project }, { type: 'replaceAsset', sha256: photo, asset: fresh }).project;
    expect(after.assets).toEqual([asset(photo), asset(screen), fresh]);
    const swapped = JSON.parse(JSON.stringify({ ...project, assets: [] }).replaceAll(photo, fresh.sha256)) as Project;
    expect({ ...after, assets: [] }).toEqual(swapped);
    expect(after.slides[2]).toBe(project.slides[2]);
  });

  it('refuses to replace an asset by itself or by one the editor cannot draw', () => {
    const start = withAssets(stateWith([imageLayer('photo', photo)]), photo);
    unchanged(start, { type: 'replaceAsset', sha256: photo, asset: asset(photo) });
    unchanged(start, { type: 'replaceAsset', sha256: photo, asset: { ...asset(screen), ext: 'svg' } });
  });

  it('keeps the slides that do not use a removed asset as they were', () => {
    const start = withAssets(stateWith([imageLayer('photo', photo)], [shape('plain')]), photo);
    const after = run(start, { type: 'removeAsset', sha256: photo });
    expect(after.project.slides[1]).toBe(start.project.slides[1]);
  });

  it('adds a font asset with its name and no pixel size', () => {
    const font: Asset = { sha256: photo, ext: 'woff2', kind: 'font', name: 'Rounded Sans' };
    expect(run(stateWith([]), { type: 'addAsset', asset: font }).project.assets).toEqual([font]);
  });

  it.each<[string, Asset]>([
    ['a font with an image extension', { sha256: photo, ext: 'png', kind: 'font' }],
    ['an image with a font extension', { sha256: photo, ext: 'ttf', kind: 'image', width: 10, height: 10 }],
  ])('refuses %s', (_name, added) => {
    unchanged(stateWith([]), { type: 'addAsset', asset: added });
  });

  it('keeps the display name of an added asset, and the first name when the same bytes come again', () => {
    const named = run(stateWith([]), { type: 'addAsset', asset: { ...asset(photo), name: 'Home.png' } });
    expect(named.project.assets).toEqual([{ ...asset(photo), name: 'Home.png' }]);
    unchanged(named, { type: 'addAsset', asset: { ...asset(photo), name: 'Copy of home.png' } });
  });

  it.each([
    ['an empty name', ''],
    ['a name longer than 200 characters', 'a'.repeat(201)],
  ])('refuses an asset with %s', (_name, name) => {
    unchanged(stateWith([]), { type: 'addAsset', asset: { ...asset(photo), name } });
  });

  it('imports screenshots onto the slides in one undo step, adding the new assets and keeping the name of one the project has', () => {
    const start = withAssets(stateWith([deviceLayer('d0', null)], []), photo);
    const named = { ...start, project: { ...start.project, assets: [{ ...asset(photo), name: 'First.png' }] } };
    const after = run(named, {
      type: 'importScreenshots',
      screenshots: [
        { asset: { ...asset(photo), name: 'Again.png' }, deviceId: 'generic-phone' },
        { asset: { ...asset(screen), name: 'Second.png' }, deviceId: 'generic-tablet' },
        { asset: asset(photo), deviceId: 'generic-phone' },
      ],
      slideNames: ['Slide 3'],
    });
    expect(after.project.assets).toEqual([{ ...asset(photo), name: 'First.png' }, { ...asset(screen), name: 'Second.png' }]);
    expect(after.project.slides.map((slide) => slide.layers.find((item) => item.type === 'device'))).toMatchObject([
      { id: 'd0', screenshotAsset: photo },
      { deviceId: 'generic-tablet', screenshotAsset: screen },
      { deviceId: 'generic-tablet', screenshotAsset: photo },
    ]);
    expect(after.project.slides[2]?.name).toBe('Slide 3');
    expect(after.slideId).toBe(named.slideId);
  });

  it.each<[string, Asset, string]>([
    ['a device the app does not have', asset(photo), 'no-such-device'],
    ['an asset that is not an image the editor draws', { ...asset(photo), ext: 'svg' }, 'generic-phone'],
  ])('refuses a screenshot import with %s', (_name, added, deviceId) => {
    unchanged(stateWith([deviceLayer('d0', null)]), { type: 'importScreenshots', screenshots: [{ asset: added, deviceId }], slideNames: [] });
  });

  it('ignores removing an asset the project does not have', () => {
    unchanged(withAssets(stateWith([]), photo), { type: 'removeAsset', sha256: screen });
  });
});
