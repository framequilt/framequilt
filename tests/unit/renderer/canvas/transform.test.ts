import { describe, expect, it } from 'vitest';
import { rotatePoint } from '../../../../src/renderer/engine/geometry';
import {
  angleAt,
  frameToLayer,
  layerFrame,
  resizeCursor,
  resizeFrame,
  rotateFrame,
  scaleFrame,
  snapAngle,
  type Frame,
  type Handle,
} from '../../../../src/renderer/canvas/transform';
import { group, shape } from '../state/fixtures';

// Where a frame point given in its own half-size units (-1 to 1 on each axis) lands on the slide.
const pointOf = (frame: Frame, u: number, v: number) =>
  rotatePoint({ x: frame.cx + (u * frame.w) / 2, y: frame.cy + (v * frame.h) / 2 }, { x: frame.cx, y: frame.cy, width: 0, height: 0 }, frame.rotation);

const tilted: Frame = { cx: 500, cy: 400, w: 200, h: 100, rotation: 30 };
const handles: Handle[] = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((y) => ({ x, y }) as Handle)).filter((handle) => handle.x !== 0 || handle.y !== 0);

describe('resizeFrame', () => {
  it.each(handles)('keeps the opposite handle fixed when dragging handle %o in a rotated frame', (handle) => {
    const pointer = { x: pointOf(tilted, handle.x, handle.y).x + 37, y: pointOf(tilted, handle.x, handle.y).y - 21 };
    const resized = resizeFrame(tilted, handle, pointer, { keepAspect: false, fromCentre: false });
    const before = pointOf(tilted, -handle.x, -handle.y);
    const after = pointOf(resized, -handle.x, -handle.y);
    expect(Math.abs(after.x - before.x)).toBeLessThan(1e-9);
    expect(Math.abs(after.y - before.y)).toBeLessThan(1e-9);
    expect(resized.rotation).toBe(30);
  });

  it('puts the dragged corner under the pointer', () => {
    const pointer = pointOf({ ...tilted, w: 300, h: 160 }, 1, 1);
    const fixed = pointOf(tilted, -1, -1);
    const target = { x: pointer.x + fixed.x - pointOf({ ...tilted, w: 300, h: 160 }, -1, -1).x, y: pointer.y + fixed.y - pointOf({ ...tilted, w: 300, h: 160 }, -1, -1).y };
    const resized = resizeFrame(tilted, { x: 1, y: 1 }, target, { keepAspect: false, fromCentre: false });
    expect(resized.w).toBeCloseTo(300, 9);
    expect(resized.h).toBeCloseTo(160, 9);
  });

  it('changes only the dragged axis for an edge handle', () => {
    const resized = resizeFrame({ cx: 100, cy: 100, w: 200, h: 100, rotation: 0 }, { x: 1, y: 0 }, { x: 260, y: 500 }, { keepAspect: false, fromCentre: false });
    expect(resized).toEqual({ cx: 130, cy: 100, w: 260, h: 100, rotation: 0 });
  });

  it.each<[string, Handle, { x: number; y: number }, { w: number; h: number }]>([
    ['a corner', { x: 1, y: 1 }, { x: 400, y: 160 }, { w: 400, h: 200 }],
    ['an edge', { x: 0, y: 1 }, { x: 0, y: 200 }, { w: 400, h: 200 }],
  ])('keeps the aspect ratio from %s with Shift', (_name, handle, pointer, size) => {
    const resized = resizeFrame({ cx: 100, cy: 50, w: 200, h: 100, rotation: 0 }, handle, pointer, { keepAspect: true, fromCentre: false });
    expect(resized.w).toBeCloseTo(size.w, 9);
    expect(resized.h).toBeCloseTo(size.h, 9);
  });

  it('resizes about the centre with Alt', () => {
    const resized = resizeFrame({ cx: 100, cy: 50, w: 200, h: 100, rotation: 0 }, { x: 1, y: 1 }, { x: 250, y: 150 }, { keepAspect: false, fromCentre: true });
    expect(resized).toEqual({ cx: 100, cy: 50, w: 300, h: 200, rotation: 0 });
  });

  it('stops at 1 design unit', () => {
    const resized = resizeFrame({ cx: 100, cy: 50, w: 200, h: 100, rotation: 0 }, { x: 1, y: 1 }, { x: -500, y: -500 }, { keepAspect: false, fromCentre: false });
    expect(resized.w).toBe(1);
    expect(resized.h).toBe(1);
  });
});

describe('layerFrame and frameToLayer', () => {
  it('give the box of a top-level layer back unchanged', () => {
    const layer = shape('a', { x: 10, y: 20, w: 30, h: 40, rotation: 50 });
    const frame = layerFrame([layer], layer);
    expect(frame).toMatchObject({ w: 30, h: 40, rotation: 50 });
    const box = frameToLayer([layer], layer, frame);
    expect(box.x).toBeCloseTo(10, 9);
    expect(box.y).toBeCloseTo(20, 9);
  });

  it('place a child of a rotated group on the slide and back', () => {
    const child = shape('a', { x: 0, y: 0, w: 100, h: 100, rotation: 10 });
    const layers = [child, group('g', ['a'], { x: 0, y: 0, w: 400, h: 200, rotation: 90 })];
    const frame = layerFrame(layers, child);
    expect(frame.cx).toBeCloseTo(250, 9);
    expect(frame.cy).toBeCloseTo(-50, 9);
    expect(frame.rotation).toBe(100);
    const box = frameToLayer(layers, child, { ...frame, cx: frame.cx + 10 });
    expect(box.x).toBeCloseTo(0, 9);
    expect(box.y).toBeCloseTo(-10, 9);
  });
});

describe('layerFrame and frameToLayer under a flipped group', () => {
  it('mirror the child centre and reverse its turn, and map a move back', () => {
    const child = shape('a', { x: 0, y: 0, w: 100, h: 100, rotation: 10 });
    const layers = [child, group('g', ['a'], { x: 0, y: 0, w: 400, h: 200, flipX: true })];
    const frame = layerFrame(layers, child);
    expect(frame.cx).toBeCloseTo(350, 9);
    expect(frame.cy).toBeCloseTo(50, 9);
    expect(frame.rotation).toBe(-10);
    const box = frameToLayer(layers, child, { ...frame, cx: frame.cx + 10, rotation: -20 });
    expect(box.x).toBeCloseTo(-10, 9);
    expect(box.y).toBeCloseTo(0, 9);
    expect(box.rotation).toBe(20);
  });
});

describe('scaleFrame', () => {
  it('maps a layer from the old common box into the new one', () => {
    const scaled = scaleFrame({ cx: 150, cy: 50, w: 100, h: 100, rotation: 0 }, { x: 0, y: 0, width: 200, height: 100 }, { x: 0, y: 0, width: 400, height: 50 });
    expect(scaled).toEqual({ cx: 300, cy: 25, w: 200, h: 50, rotation: 0 });
  });

  it('swaps the scale of the axes for a layer turned a quarter', () => {
    const scaled = scaleFrame({ cx: 50, cy: 50, w: 100, h: 20, rotation: 90 }, { x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 200, height: 100 });
    expect(scaled.w).toBeCloseTo(100, 9);
    expect(scaled.h).toBeCloseTo(40, 9);
  });
});

describe('rotation', () => {
  it('turns a frame about another point', () => {
    const turned = rotateFrame({ cx: 200, cy: 100, w: 10, h: 10, rotation: 20 }, { x: 100, y: 100 }, 90);
    expect(turned.cx).toBeCloseTo(100, 9);
    expect(turned.cy).toBeCloseTo(200, 9);
    expect(turned.rotation).toBe(110);
  });

  it.each([
    [{ x: 1, y: 0 }, 0],
    [{ x: 0, y: 1 }, 90],
    [{ x: -1, y: 0 }, 180],
    [{ x: 0, y: -1 }, -90],
  ])('measures the angle to %o as %d degrees clockwise', (point, degrees) => {
    expect(angleAt({ x: 0, y: 0 }, point)).toBeCloseTo(degrees, 9);
  });

  it.each([
    [7, 0],
    [8, 15],
    [-22, -15],
    [-23, -30],
    [172, 165],
  ])('snaps %d degrees to %d', (degrees, expected) => {
    expect(snapAngle(degrees)).toBe(expected);
  });
});

describe('resizeCursor', () => {
  it.each<[Handle, number, string]>([
    [{ x: 1, y: 0 }, 0, 'ew-resize'],
    [{ x: 0, y: -1 }, 0, 'ns-resize'],
    [{ x: 1, y: 1 }, 0, 'nwse-resize'],
    [{ x: 1, y: -1 }, 0, 'nesw-resize'],
    [{ x: 1, y: 0 }, 90, 'ns-resize'],
    [{ x: 1, y: 0 }, 40, 'nwse-resize'],
    [{ x: -1, y: -1 }, -45, 'ew-resize'],
  ])('shows the cursor for handle %o turned %d degrees', (handle, rotation, cursor) => {
    expect(resizeCursor(handle, rotation)).toBe(cursor);
  });
});
