import { describe, expect, it } from 'vitest';
import { fitWindowBounds } from '../../../src/main/window-bounds';

const primary = { x: 0, y: 0, width: 1920, height: 1080 };
const secondary = { x: 1920, y: 0, width: 1440, height: 900 };
const saved = (x: number, y: number, width = 1200, height = 800) => ({ x, y, width, height, maximized: false });

describe('fitWindowBounds', () => {
  it('centres the default size on the primary display when nothing is saved', () => {
    expect(fitWindowBounds(undefined, [primary], primary)).toEqual({ x: 240, y: 90, width: 1440, height: 900 });
  });

  it('fits the default size to a work area smaller than it', () => {
    const laptop = { x: 0, y: 25, width: 1366, height: 743 };
    expect(fitWindowBounds(undefined, [laptop], laptop)).toEqual({ x: 0, y: 25, width: 1366, height: 743 });
  });

  it('keeps saved bounds that are fully on a display', () => {
    expect(fitWindowBounds(saved(2000, 50), [primary, secondary], primary)).toEqual({ x: 2000, y: 50, width: 1200, height: 800 });
  });

  it('moves a partly off-screen window back inside its display', () => {
    expect(fitWindowBounds(saved(1500, -100), [primary], primary)).toEqual({ x: 720, y: 0, width: 1200, height: 800 });
  });

  it('centres on the primary display when the saved display was removed', () => {
    expect(fitWindowBounds(saved(2000, 50), [primary], primary)).toEqual({ x: 360, y: 140, width: 1200, height: 800 });
  });

  it('shrinks a window larger than its display but not below the minimum size', () => {
    const small = { x: 0, y: 0, width: 1024, height: 640 };
    expect(fitWindowBounds(saved(0, 0, 3000, 2000), [small], small)).toEqual({ x: 0, y: 0, width: 1100, height: 700 });
    expect(fitWindowBounds(saved(0, 0, 3000, 2000), [primary], primary)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
  });
});
