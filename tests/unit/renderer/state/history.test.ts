import { describe, expect, it } from 'vitest';
import { historyLabels, type Command } from '../../../../src/renderer/state/commands';
import { assetsInUse, cancelGesture, canRedo, canUndo, createSession, dispatch, markSaved, redo, redoLabel, undo, undoAssetBytes, undoLabel, type Session } from '../../../../src/renderer/state/history';
import { checkIntegrity } from '../../../../src/shared/model/integrity';
import catalog from '../../../../src/shared/locales/en.json';
import type { Asset } from '../../../../src/shared/model/types';
import { deps, group, layer, projectWith, shape } from './fixtures';

const start = (): Session => createSession(projectWith([shape('a'), shape('b')], [shape('c')]));
const move = (dx: number, gestureId?: string): Command => ({ type: 'moveLayers', moves: [{ id: 'a', dx, dy: 0 }], ...(gestureId === undefined ? {} : { gestureId }) });
const steps = (session: Session): number => {
  let count = 0;
  for (let current = session; canUndo(current); current = undo(current)) count += 1;
  return count;
};

describe('history', () => {
  const editorDeps = deps();

  it('records edits but not selection or view changes', () => {
    const selected = dispatch(start(), { type: 'select', layerIds: ['a'] }, editorDeps);
    expect(selected.state.selection).toEqual(['a']);
    expect(canUndo(selected)).toBe(false);
    expect(canUndo(dispatch(selected, move(5), editorDeps))).toBe(true);
  });

  it('returns the same session for a command that changes nothing', () => {
    const session = start();
    expect(dispatch(session, move(0), editorDeps)).toBe(session);
    expect(dispatch(session, { type: 'deleteLayers', layerIds: ['missing'] }, editorDeps)).toBe(session);
  });

  it('restores the selection and current slide each step had', () => {
    const selected = dispatch(start(), { type: 'select', layerIds: ['a', 'b'] }, editorDeps);
    const deleted = dispatch(selected, { type: 'deleteLayers', layerIds: ['a', 'b'] }, editorDeps);
    const elsewhere = dispatch(deleted, { type: 'setCurrentSlide', slideId: 'slide-1' }, editorDeps);
    const undone = undo(elsewhere);
    expect(undone.state).toMatchObject({ slideId: 'slide-0', selection: ['a', 'b'] });
    expect(redo(undone).state).toMatchObject({ slideId: 'slide-0', selection: [] });
  });

  it('clears the redo list on a new edit', () => {
    const undone = undo(dispatch(start(), move(5), editorDeps));
    expect(canRedo(undone)).toBe(true);
    expect(canRedo(dispatch(undone, move(7), editorDeps))).toBe(false);
  });

  it('keeps the last 200 steps and drops the oldest', () => {
    let session = start();
    const afterFirst = dispatch(session, move(1), editorDeps);
    session = afterFirst;
    for (let index = 0; index < 200; index += 1) session = dispatch(session, move(1), editorDeps);
    expect(steps(session)).toBe(200);
    while (canUndo(session)) session = undo(session);
    expect(session.state.project).toBe(afterFirst.state.project);
  });

  it('merges a gesture of 50 moves into one undo step', () => {
    const initial = start();
    let session = initial;
    for (let index = 0; index < 50; index += 1) session = dispatch(session, move(1, 'drag-1'), editorDeps);
    expect(layer(session.state, 'a').x).toBe(150);
    expect(steps(session)).toBe(1);
    expect(undo(session).state.project).toBe(initial.state.project);
  });

  it('keeps two gestures as two steps', () => {
    let session = start();
    for (let index = 0; index < 5; index += 1) session = dispatch(session, move(1, 'drag-1'), editorDeps);
    for (let index = 0; index < 5; index += 1) session = dispatch(session, move(1, 'drag-2'), editorDeps);
    expect(steps(session)).toBe(2);
    expect(layer(undo(session).state, 'a').x).toBe(105);
  });

  it('starts a new step when a gesture continues after an undo', () => {
    const first = dispatch(dispatch(start(), move(1), editorDeps), move(1, 'drag-1'), editorDeps);
    const resumed = dispatch(undo(first), move(1, 'drag-1'), editorDeps);
    expect(steps(resumed)).toBe(2);
  });

  it('labels each step with a catalog key', () => {
    const session = dispatch(start(), move(5), editorDeps);
    expect(undoLabel(session)).toBe('history.moveLayers');
    expect(redoLabel(session)).toBeNull();
    expect(redoLabel(undo(session))).toBe('history.moveLayers');
    for (const key of Object.values(historyLabels)) expect(catalog).toHaveProperty([key]);
  });

  it('labels a step with the catalog key its command carries', () => {
    const session = dispatch(start(), { ...move(5), label: 'history.alignLeft' }, editorDeps);
    expect(undoLabel(session)).toBe('history.alignLeft');
  });

  it('cancels an open gesture back to the session before it, keeping the redo list', () => {
    const undone = undo(dispatch(start(), move(3), editorDeps));
    const selected = dispatch(undone, { type: 'select', layerIds: ['a'] }, editorDeps);
    let dragging = selected;
    for (let index = 0; index < 5; index += 1) dragging = dispatch(dragging, move(1, 'drag-1'), editorDeps);
    const cancelled = cancelGesture(dragging, 'drag-1');
    expect(cancelled.state).toEqual(selected.state);
    expect(steps(cancelled)).toBe(0);
    expect(canRedo(cancelled)).toBe(true);
  });

  it('cancels nothing for a gesture that is no longer the newest step', () => {
    const dragged = dispatch(start(), move(1, 'drag-1'), editorDeps);
    const undone = undo(dragged);
    expect(cancelGesture(undone, 'drag-1')).toBe(undone);
    const later = dispatch(dragged, move(1), editorDeps);
    expect(cancelGesture(later, 'drag-1')).toBe(later);
    expect(cancelGesture(start(), 'drag-1')).toEqual(start());
  });

  it('is dirty after an edit until marked saved, and clean again when undone to the saved project', () => {
    const edited = dispatch(start(), move(5), editorDeps);
    expect(start().state.dirty).toBe(false);
    expect(edited.state.dirty).toBe(true);
    const saved = markSaved(edited);
    expect(saved.state.dirty).toBe(false);
    expect(undo(saved).state.dirty).toBe(true);
    expect(redo(undo(saved)).state.dirty).toBe(false);
  });
});

// Mulberry32: a small seeded generator so the run is the same every time.
const seeded = (seed: number): (() => number) => {
  let value = seed;
  return () => {
    value = (value + 0x6d2b79f5) | 0;
    let mixed = Math.imul(value ^ (value >>> 15), 1 | value);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

describe('images kept for undo', () => {
  const asset = (n: number): Asset => ({ sha256: n.toString(16).padStart(64, '0'), ext: 'png', kind: 'image', width: 10, height: 10 });
  // Each image is a quarter of the limit, so the fifth removed image passes it.
  const imageDeps = { ...deps(), assetBytes: () => undoAssetBytes / 4 };
  const addThenRemove = (count: number): Session => {
    let session = start();
    for (let n = 1; n <= count; n += 1) session = dispatch(session, { type: 'addAsset', asset: asset(n) }, imageDeps);
    for (let n = 1; n <= count; n += 1) session = dispatch(session, { type: 'removeAsset', sha256: asset(n).sha256 }, imageDeps);
    return session;
  };

  it('lists the images of the present project apart from those only undo or redo can bring back', () => {
    const added = dispatch(dispatch(start(), { type: 'addAsset', asset: asset(1) }, imageDeps), { type: 'addAsset', asset: asset(2) }, imageDeps);
    const removed = dispatch(added, { type: 'removeAsset', sha256: asset(1).sha256 }, imageDeps);
    expect(assetsInUse(removed)).toEqual({ present: new Set([asset(2).sha256]), kept: new Set([asset(1).sha256]) });
    expect(assetsInUse(undo(undo(removed)))).toEqual({ present: new Set([asset(1).sha256]), kept: new Set([asset(2).sha256]) });
  });

  it('keeps every step while the images only undo needs stay within the limit', () => {
    expect(steps(addThenRemove(4))).toBe(8);
  });

  it('drops the oldest steps, with the images only they need, once those images pass the limit', () => {
    const session = addThenRemove(6);
    expect(assetsInUse(session).kept.size).toBeLessThanOrEqual(4);
    expect(steps(session)).toBeLessThan(12);
  });

  it('still undoes the newest removal back to the picture after dropping old steps', () => {
    expect(undo(addThenRemove(6)).state.project.assets.map((entry) => entry.sha256)).toEqual([asset(6).sha256]);
  });

  it('never counts images the present project uses', () => {
    let session = start();
    for (let n = 1; n <= 8; n += 1) session = dispatch(session, { type: 'addAsset', asset: asset(n) }, imageDeps);
    expect(steps(session)).toBe(8);
  });
});

describe('random command sequences', () => {
  it('keep the project consistent and undo back to the start', () => {
    const random = seeded(20261224);
    const pick = <T,>(items: readonly T[]): T => {
      const item = items[Math.floor(random() * items.length)];
      if (item === undefined) throw new Error('nothing to pick');
      return item;
    };
    const editorDeps = deps();
    const initial = createSession(projectWith([shape('a'), shape('b', { locked: true }), shape('c'), group('g', ['c'], { rotation: 30 })], [shape('d')]));
    let session = initial;
    for (let index = 0; index < 300; index += 1) {
      const { project, slideId } = session.state;
      const slide = project.slides.find((candidate) => candidate.id === slideId);
      const layerIds = slide?.layers.map((candidate) => candidate.id) ?? [];
      const someIds = layerIds.filter(() => random() < 0.4);
      const anyId = layerIds.length > 0 ? pick(layerIds) : 'none';
      const groupIds = slide?.layers.filter((candidate) => candidate.type === 'group').map((candidate) => candidate.id) ?? [];
      const slideIds = project.slides.map((candidate) => candidate.id);
      const commands: Command[] = [
        { type: 'addLayer', layer: shape('new', { x: random() * 1000, y: random() * 1000 }) },
        { type: 'deleteLayers', layerIds: someIds },
        { type: 'duplicateLayers', layerIds: someIds },
        { type: 'moveLayers', moves: someIds.map((id) => ({ id, dx: random() * 40 - 20, dy: random() * 40 - 20 })) },
        { type: 'resizeLayer', layerId: anyId, x: random() * 500, y: random() * 500, w: random() * 500, h: random() * 500 },
        { type: 'rotateLayers', layerIds: someIds, rotation: random() * 1000 - 500 },
        { type: 'setLayerProps', layerIds: someIds, patch: { opacity: random(), locked: random() < 0.2, hidden: random() < 0.2 } },
        { type: 'reorderLayer', layerId: anyId, to: pick(['forward', 'backward', 'front', 'back', Math.floor(random() * 5)] as const) },
        { type: 'groupLayers', layerIds: someIds, name: 'Group' },
        { type: 'ungroupLayer', layerId: groupIds.length > 0 ? pick(groupIds) : anyId },
        { type: 'copyLayersToSlide', layerIds: someIds, slideId: pick(slideIds) },
        { type: 'addSlide', name: 'Added' },
        { type: 'duplicateSlide', slideId: pick(slideIds), name: 'Copy' },
        { type: 'deleteSlide', slideId: pick(slideIds) },
        { type: 'reorderSlide', slideId: pick(slideIds), index: Math.floor(random() * slideIds.length) },
        { type: 'renameSlide', slideId: pick(slideIds), name: `Slide ${String(index)}` },
        { type: 'setSlideBackground', slideId: pick(slideIds), background: { type: 'solid', colour: '#00FF00' } },
        { type: 'select', layerIds: someIds },
        { type: 'toggleSelection', layerId: anyId },
        { type: 'selectAll' },
        { type: 'setCurrentSlide', slideId: pick(slideIds) },
      ];
      // The first eleven are layer commands; favouring them keeps the slides from filling with empty copies.
      const command = random() < 0.6 ? pick(commands.slice(0, 11)) : pick(commands);
      // Pairs of commands share a gesture so 300 commands stay inside the 200 step history.
      session = dispatch(session, { ...command, gestureId: `g${String(Math.floor(index / 2))}` }, editorDeps);
      expect(checkIntegrity(session.state.project)).toEqual([]);
      const current = session.state.project.slides.find((candidate) => candidate.id === session.state.slideId);
      expect(current).toBeDefined();
      for (const id of session.state.selection) expect(current?.layers.some((candidate) => candidate.id === id)).toBe(true);
    }
    const final = session.state.project;
    expect(final).not.toBe(initial.state.project);
    while (canUndo(session)) session = undo(session);
    expect(session.state.project).toBe(initial.state.project);
    while (canRedo(session)) session = redo(session);
    expect(session.state.project).toBe(final);
  });
});
