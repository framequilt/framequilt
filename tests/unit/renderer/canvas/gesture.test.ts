import { describe, expect, it } from 'vitest';
import { moveCommands, resizeCommands, rotateCommands, startFrames } from '../../../../src/renderer/canvas/gesture';
import { rectFrame } from '../../../../src/renderer/canvas/transform';
import { applyCommand, type Command } from '../../../../src/renderer/state/commands';
import type { EditorState } from '../../../../src/renderer/state/editor';
import { deps, group, layer, shape, stateWith } from '../state/fixtures';

const apply = (state: EditorState, commands: Command[]): EditorState => commands.reduce((current, command) => applyCommand(current, command, deps()), state);
const select = (state: EditorState, ids: string[]): EditorState => applyCommand(state, { type: 'select', layerIds: ids }, deps());

describe('moveCommands', () => {
  it('moves the selection to its start place plus the delta, whatever moved before', () => {
    const start = select(stateWith([shape('a', { x: 100, y: 100 }), shape('b', { x: 400, y: 100 })]), ['a', 'b']);
    const frames = startFrames(start);
    const halfway = apply(start, moveCommands(start, frames, { x: 5, y: 5 }));
    const done = apply(halfway, moveCommands(halfway, frames, { x: 30, y: -10 }));
    expect(layer(done, 'a')).toMatchObject({ x: 130, y: 90 });
    expect(layer(done, 'b')).toMatchObject({ x: 430, y: 90 });
  });

  it('moves a child of a rotated group by the delta as seen on the slide', () => {
    const start = select(stateWith([shape('a', { x: 0, y: 0, w: 100, h: 100 }), group('g', ['a'], { x: 0, y: 0, w: 400, h: 200, rotation: 90 })]), ['a']);
    const frames = startFrames(start);
    const after = apply(start, moveCommands(start, frames, { x: 40, y: 0 }));
    expect(startFrames(after)[0]?.frame.cx).toBeCloseTo((frames[0]?.frame.cx ?? 0) + 40, 9);
    expect(startFrames(after)[0]?.frame.cy).toBeCloseTo(frames[0]?.frame.cy ?? 0, 9);
  });

  it('moves duplicates in place of the originals they copy', () => {
    const start = select(stateWith([shape('a', { x: 100, y: 100 })]), ['a']);
    const frames = startFrames(start);
    const duplicated = applyCommand(start, { type: 'duplicateLayers', layerIds: ['a'] }, deps());
    const copy = duplicated.selection[0] ?? '';
    const after = apply(duplicated, moveCommands(duplicated, frames, { x: 50, y: 0 }));
    expect(layer(after, 'a')).toMatchObject({ x: 100, y: 100 });
    expect(layer(after, copy)).toMatchObject({ x: 150, y: 100 });
  });
});

describe('resizeCommands', () => {
  it('gives a single layer the new frame', () => {
    const start = select(stateWith([shape('a', { x: 100, y: 100, w: 200, h: 100 })]), ['a']);
    const frames = startFrames(start);
    const after = apply(start, resizeCommands(start, frames, rectFrame({ x: 100, y: 100, width: 200, height: 100 }), rectFrame({ x: 100, y: 100, width: 300, height: 50 })));
    expect(layer(after, 'a')).toMatchObject({ x: 100, y: 100, w: 300, h: 50 });
  });

  it('scales several layers about their common box', () => {
    const start = select(stateWith([shape('a', { x: 0, y: 0, w: 100, h: 100 }), shape('b', { x: 300, y: 100, w: 100, h: 100 })]), ['a', 'b']);
    const frames = startFrames(start);
    const after = apply(start, resizeCommands(start, frames, rectFrame({ x: 0, y: 0, width: 400, height: 200 }), rectFrame({ x: 0, y: 0, width: 200, height: 400 })));
    expect(layer(after, 'a')).toMatchObject({ x: 0, y: 0, w: 50, h: 200 });
    expect(layer(after, 'b')).toMatchObject({ x: 150, y: 200, w: 50, h: 200 });
  });
});

describe('rotateCommands', () => {
  it('turns several layers about the common centre and stores each turn in range', () => {
    const start = select(stateWith([shape('a', { x: 0, y: 0, w: 100, h: 100, rotation: 170 }), shape('b', { x: 200, y: 0, w: 100, h: 100 })]), ['a', 'b']);
    const frames = startFrames(start);
    const after = apply(start, rotateCommands(start, frames, { x: 150, y: 50 }, 90));
    expect(layer(after, 'a').rotation).toBe(-100);
    expect(layer(after, 'a').x).toBeCloseTo(100, 9);
    expect(layer(after, 'a').y).toBeCloseTo(-100, 9);
    expect(layer(after, 'b').rotation).toBe(90);
    expect(layer(after, 'b').x).toBeCloseTo(100, 9);
    expect(layer(after, 'b').y).toBeCloseTo(100, 9);
  });

  it('labels every command of a gesture with the gesture kind', () => {
    const start = select(stateWith([shape('a')]), ['a']);
    const frames = startFrames(start);
    expect(new Set(rotateCommands(start, frames, { x: 0, y: 0 }, 10).map((command) => command.label))).toEqual(new Set(['history.rotateLayers']));
    expect(new Set(moveCommands(start, frames, { x: 3, y: 0 }).map((command) => command.label))).toEqual(new Set(['history.moveLayers']));
  });
});
