import { describe, expect, it } from 'vitest';
import { addGlow, addStop, firstColour, imagesShownFor, moveStop, panoramaRun, removeGlow, removeStop, switchStyle } from '../../../../src/renderer/state/backgrounds';
import type { GradientBackground, GradientStop, MeshBackground, MeshGlow, PanoramaFill } from '../../../../src/shared/model/types';
import { backgroundInRange, ranges } from '../../../../src/shared/ranges';

const gradient = (stops: GradientStop[], grain?: number): GradientBackground => ({ type: 'gradient', kind: 'linear', angle: 90, stops, ...(grain === undefined ? {} : { grain }) });
const two: GradientStop[] = [
  { colour: '#000000', position: 0 },
  { colour: '#FFFFFF', position: 1 },
];
const glow = (x: number, y: number): MeshGlow => ({ colour: '#FF0000', x, y, radius: 0.5, opacity: 1 });
const photo = 'a'.repeat(64);

describe('switchStyle', () => {
  it.each(['solid', 'gradient', 'mesh', 'pattern'] as const)('carries the first colour and the grain into %s', (style) => {
    const next = switchStyle({ type: 'solid', colour: '#12AB34', grain: 0.3 }, style, undefined);
    expect(next && firstColour(next)).toBe('#12AB34');
    expect(next?.grain).toBe(0.3);
    expect(next && backgroundInRange(next)).toBe(true);
  });

  it('restores the values a style had earlier in the visit, still carrying the grain', () => {
    const earlier = gradient([{ colour: '#111111', position: 0.2 }, { colour: '#222222', position: 0.8 }], 0.1);
    expect(switchStyle({ type: 'solid', colour: '#ABCDEF', grain: 0.5 }, 'gradient', earlier)).toEqual({ ...earlier, grain: 0.5 });
  });

  it('drops the grain when the current fill has none', () => {
    expect(switchStyle({ type: 'solid', colour: '#ABCDEF' }, 'gradient', gradient(two, 0.4))).not.toHaveProperty('grain');
  });

  it('gives no image fill without an image to show', () => {
    expect(switchStyle({ type: 'solid', colour: '#ABCDEF' }, 'image', undefined)).toBeNull();
  });

  it('keeps the remembered image when switching back to it', () => {
    const image: PanoramaFill = { type: 'image', asset: photo, blur: 4, darken: 0.2, position: { x: 0.5, y: 0.5 }, scale: 1 };
    expect(switchStyle({ type: 'solid', colour: '#ABCDEF' }, 'image', image)).toEqual(image);
  });

  it('starts from white when leaving an image, which has no colour of its own', () => {
    const image: PanoramaFill = { type: 'image', asset: photo, blur: 0, darken: 0, position: { x: 0.5, y: 0.5 }, scale: 1 };
    expect(switchStyle(image, 'solid', undefined)).toEqual({ type: 'solid', colour: '#FFFFFF' });
  });
});

describe('gradient stops', () => {
  it('adds a stop at a clicked position with the colour the gradient has there', () => {
    const { stops, index } = addStop(two, 0.5) ?? { stops: [], index: -1 };
    expect(stops).toHaveLength(3);
    expect(stops[index]).toEqual({ colour: '#808080', position: 0.5 });
  });

  it('adds a stop without a position in the middle of the widest gap', () => {
    const stops: GradientStop[] = [...two, { colour: '#FF0000', position: 0.2 }];
    expect(addStop(stops)?.stops.at(-1)?.position).toBe(0.6);
  });

  it('never puts a new stop on the position of an existing one', () => {
    const added = addStop(two, 1);
    expect(added?.stops.filter((stop) => stop.position === 1)).toHaveLength(1);
  });

  it('refuses a stop past the largest stop count', () => {
    const full = Array.from({ length: ranges.stopCount.max }, (_, index) => ({ colour: '#000000', position: index / (ranges.stopCount.max - 1) }));
    expect(addStop(full, 0.5)).toBeNull();
  });

  it('removes a stop but never below two', () => {
    expect(removeStop([...two, { colour: '#FF0000', position: 0.5 }], 2)).toEqual(two);
    expect(removeStop(two, 0)).toBeNull();
  });

  it('moves a stop, clamped to the ends and rounded to the step, keeping its place in the list', () => {
    expect(moveStop(two, 0, 0.337)).toEqual([{ colour: '#000000', position: 0.34 }, two[1]]);
    expect(moveStop(two, 0, -2)?.[0]?.position).toBe(0);
    expect(moveStop(two, 1, 7)?.[1]?.position).toBe(1);
  });
});

describe('mesh glows', () => {
  const mesh = (glows: MeshGlow[]): MeshBackground => ({ type: 'mesh', base: '#000000', glows });

  it('adds a glow where no other glow sits', () => {
    const first = addGlow(mesh([]).glows) ?? [];
    const second = addGlow(first) ?? [];
    expect(second).toHaveLength(2);
    expect(second[1]).not.toMatchObject({ x: second[0]?.x, y: second[0]?.y });
    const crowded = [glow(0.25, 0.25), glow(0.75, 0.3), glow(0.4, 0.75)];
    const added = addGlow(crowded)?.at(-1);
    expect(crowded.some((other) => other.x === added?.x && other.y === added.y)).toBe(false);
  });

  it('refuses a sixth glow and removes one', () => {
    const five = Array.from({ length: 5 }, (_, index) => glow(index / 5, 0.5));
    expect(addGlow(five)).toBeNull();
    expect(removeGlow(five, 0)).toEqual(five.slice(1));
  });
});

describe('panoramaRun', () => {
  const order = ['a', 'b', 'c', 'd'];

  it('accepts neighbouring slides and returns them in strip order', () => {
    expect(panoramaRun(order, ['c', 'b'])).toEqual({ ok: true, slideIds: ['b', 'c'] });
  });

  it('refuses fewer than two slides', () => {
    expect(panoramaRun(order, ['b'])).toEqual({ ok: false, reason: 'few' });
  });

  it('refuses the only slide of the strip for a reason of its own', () => {
    expect(panoramaRun(['a'], ['a'])).toEqual({ ok: false, reason: 'single' });
  });

  it('refuses a selection with a gap', () => {
    expect(panoramaRun(order, ['a', 'c'])).toEqual({ ok: false, reason: 'gap' });
  });

  it('refuses a slide that is not in the strip', () => {
    expect(panoramaRun(order, ['a', 'x'])).toEqual({ ok: false, reason: 'gap' });
  });
});

describe('imagesShownFor', () => {
  it('keeps the images shown for one project and starts empty for another', () => {
    imagesShownFor('project-a').set('slide-1', photo);
    expect(imagesShownFor('project-a').get('slide-1')).toBe(photo);
    expect(imagesShownFor('project-b').size).toBe(0);
    expect(imagesShownFor('project-a').size).toBe(0);
  });
});
