import { describe, expect, it } from 'vitest';
import { paintedBounds } from '../../../../src/renderer/engine/bounds';
import type { Layer } from '../../../../src/shared/model/types';

const base = { name: 'layer', rotation: 0, opacity: 1, locked: false, hidden: false };
const rect = (extra: Partial<Layer> = {}): Layer => ({ ...base, id: 'r', x: 100, y: 200, w: 300, h: 100, type: 'shape', kind: 'rect', fill: '#FFFFFF', ...extra }) as Layer;
const device = (extra: Partial<Layer> = {}): Layer =>
  ({
    ...base,
    id: 'd',
    x: 0,
    y: 0,
    w: 400,
    h: 800,
    type: 'device',
    deviceId: 'generic-phone',
    finishId: 'graphite',
    style: 'flat',
    tilt: { x: 0, y: 0 },
    screenshotAsset: null,
    screenshotFit: 'cover',
    screenshotOffset: { x: 0, y: 0 },
    screenshotScale: 1,
    frameShadow: false,
    glare: false,
    ...extra,
  }) as Layer;

const close = (actual: { x: number; y: number; width: number; height: number }, expected: typeof actual): void => {
  for (const key of ['x', 'y', 'width', 'height'] as const) expect(actual[key]).toBeCloseTo(expected[key], 6);
};

describe('paintedBounds', () => {
  it.each([
    ['is the box for a plain layer', rect(), { x: 100, y: 200, width: 300, height: 100 }],
    ['grows by half the stroke', rect({ stroke: { colour: '#000000', width: 20 } }), { x: 90, y: 190, width: 320, height: 120 }],
    ['grows by twice the shadow blur around the box and its offset copy', rect({ shadow: { colour: '#000000', blur: 10, offsetX: 30, offsetY: -40 } }), { x: 80, y: 140, width: 370, height: 180 }],
    ['covers the rotated box', rect({ rotation: 90 }), { x: 200, y: 100, width: 100, height: 300 }],
    ['grows a text layer by its outline width', { ...rect(), type: 'text', outline: { colour: '#000000', width: 6 } } as unknown as Layer, { x: 94, y: 194, width: 312, height: 112 }],
  ])('%s', (_name, layer, expected) => {
    close(paintedBounds(layer, [layer]), expected);
  });

  it('includes the frame shadow of a device that has no shadow of its own', () => {
    const bounds = paintedBounds(device({ frameShadow: true }), []);
    expect(bounds.x).toBeLessThan(0);
    expect(bounds.y + bounds.height).toBeGreaterThan(800);
  });

  it('allows a tilted device to reach outside its box', () => {
    const bounds = paintedBounds(device({ style: '3d', tilt: { x: 20, y: 30 } }), []);
    expect(bounds.x).toBeLessThan(0);
    expect(bounds.x + bounds.width).toBeGreaterThan(400);
  });

  it('is the union of the painted children turned with the group about its centre, plus the group shadow', () => {
    const a = rect({ id: 'a', x: 0, y: 0, w: 100, h: 100, shadow: { colour: '#000000', blur: 5, offsetX: 0, offsetY: 0 } });
    const b = rect({ id: 'b', x: 300, y: 0, w: 100, h: 100 });
    const group = { ...base, id: 'g', x: 0, y: 0, w: 400, h: 100, rotation: 180, type: 'group', children: ['a', 'b', 'g', 'gone'], shadow: { colour: '#000000', blur: 0, offsetX: 0, offsetY: 50 } } as Layer;
    close(paintedBounds(group, [a, b, group]), { x: 0, y: -10, width: 410, height: 170 });
  });

  it('leaves out hidden children', () => {
    const a = rect({ id: 'a', x: 0, y: 0, w: 100, h: 100 });
    const b = rect({ id: 'b', x: 900, y: 0, w: 100, h: 100, hidden: true });
    const group = { ...base, id: 'g', x: 0, y: 0, w: 100, h: 100, type: 'group', children: ['a', 'b'] } as Layer;
    close(paintedBounds(group, [a, b, group]), { x: 0, y: 0, width: 100, height: 100 });
  });
});
