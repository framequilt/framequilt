import { describe, expect, it } from 'vitest';
import { badgeChoices, newBadgeLayer, newDeviceLayer, newElementLayer, newShapeLayer, newTextLayer, shapeChoices } from '../../../src/renderer/layers';
import { devicePack } from '../../../src/shared/devices/devices';
import { createBlankProject } from '../../../src/shared/model/blank';
import { frameExtent } from '../../../src/renderer/engine/device-frame';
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

describe('newDeviceLayer', () => {
  const design = { width: 1320, height: 2868 };

  it.each(devicePack.devices.map((device) => [device.id, device] as const))('gives %s a box in the middle that the whole frame fills', (_id, device) => {
    const layer = newDeviceLayer(design, device, null);
    const frame = frameExtent(device);
    expect(Math.abs(layer.w / layer.h - frame.w / frame.h)).toBeLessThan(0.01);
    expect(Math.max(layer.w / design.width, layer.h / design.height)).toBeCloseTo(0.8, 2);
    expect(Math.abs(layer.x + layer.w / 2 - design.width / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(layer.y + layer.h / 2 - design.height / 2)).toBeLessThanOrEqual(1);
  });

  it('counts straps and a laptop base, which reach past the body', () => {
    for (const kind of ['watch', 'laptop']) {
      const device = devicePack.devices.find((candidate) => candidate.kind === kind && candidate.parts.some((part) => part.kind === 'band' || part.kind === 'base'));
      if (!device) throw new Error(`The pack needs a ${kind}`);
      const layer = newDeviceLayer(design, device, null);
      expect(Math.abs(layer.w / layer.h - device.body.w / device.body.h)).toBeGreaterThan(0.02);
    }
  });
});

describe('the layers of the elements panel', () => {
  const design = { width: 1320, height: 2868 };
  const texts = { name: 'Badge', value: '1', label: 'Best' };
  const added = [
    ...shapeChoices.map((choice) => ({ choice: choice, make: (size: typeof design) => newShapeLayer(size, choice, 'Shape') })),
    ...badgeChoices.map((type) => ({ choice: type, make: (size: typeof design) => newBadgeLayer(size, type, 'de', texts) })),
    { choice: 'object', make: (size: typeof design) => newElementLayer(size, 'pack', { id: 'trophy', name: 'Trophy' }) },
  ];

  it.each(added)('puts a $choice in the middle, inside the slide and the ranges, on a portrait and a landscape slide', ({ make }) => {
    for (const size of [design, { width: 2853, height: 2007 }]) {
      const layer = make(size);
      expect(Math.abs(layer.x + layer.w / 2 - size.width / 2)).toBeLessThanOrEqual(1);
      expect(Math.abs(layer.y + layer.h / 2 - size.height / 2)).toBeLessThanOrEqual(1);
      expect(layer.x).toBeGreaterThan(0);
      expect(layer.y).toBeGreaterThan(0);
      expect(layerInRange(layer)).toBe(true);
    }
  });

  it('makes a line from a stroke only, and writes the texts of a badge in the given locale', () => {
    const line = newShapeLayer(design, 'line', 'Line');
    expect(line.fill).toBeUndefined();
    expect(line.stroke?.width).toBeGreaterThan(0);
    expect(newBadgeLayer(design, 'rank', 'de', texts)).toMatchObject({ badgeType: 'rank', value: { de: '1' }, label: { de: 'Best' }, variant: 'filled' });
  });
});
