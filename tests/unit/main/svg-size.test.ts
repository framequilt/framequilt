import { describe, expect, it } from 'vitest';
import { describeFaults, drawingWindow, frameFault, rasterSide, rasterSize, svgSize } from '../../../src/main/svg-size';

describe('svgSize', () => {
  it.each([
    ['width and height', '<svg width="40" height="20">', { width: 40, height: 20 }],
    ['width and height in pixels and points', `<svg width='40px' height="30pt">`, { width: 40, height: 40 }],
    ['width and height in inches over a different viewBox', '<svg width="1in" height="2in" viewBox="0 0 5 5">', { width: 96, height: 192 }],
    ['a viewBox only', '<svg viewBox="0 0 24 12">', { width: 24, height: 12 }],
    ['a viewBox with commas', '<svg viewBox="-5,-5,30,60">', { width: 30, height: 60 }],
    ['a width and a viewBox', '<svg width="100" viewBox="0 0 24 12">', { width: 100, height: 50 }],
    ['a height and a viewBox', '<svg height="100" viewBox="0 0 24 12">', { width: 200, height: 100 }],
    ['percentages and a viewBox', '<svg width="100%" height="100%" viewBox="0 0 3 4">', { width: 3, height: 4 }],
    ['neither', '<svg xmlns="http://www.w3.org/2000/svg">', { width: 300, height: 150 }],
    ['a width only', '<svg width="600">', { width: 600, height: 150 }],
    ['a broken viewBox as no viewBox', '<svg viewBox="0 0 x 2">', { width: 300, height: 150 }],
    ['auto and relative units as no size of their own', '<svg width="auto" height="10em" viewBox="0 0 3 4">', { width: 3, height: 4 }],
    ['a signed size', '<svg width="+8" height="2">', { width: 8, height: 2 }],
    ['sizes on a prefixed root', '<svg:svg width="8" height="2"/>', { width: 8, height: 2 }],
    ['an attribute whose name ends like a size', '<svg data-width="900" width="10" height="10">', { width: 10, height: 10 }],
    // The tag is read as Latin-1, where the second UTF-8 byte of "à" is a no-break space.
    ['a name with a no-break space byte in it', '<svg width="10" height="10" data-\u00c3\u00a0width="none">', { width: 10, height: 10 }],
  ])('reads %s', (_name, tag, size) => {
    expect(svgSize(tag)).toEqual(size);
  });

  it.each([
    ['a zero size', '<svg width="0" height="10">'],
    ['a negative size', '<svg width="10" height="-4">'],
    ['a size that is not a number', '<svg width="wide" height="10">'],
    ['a size in an unknown unit', '<svg width="10qq" height="10">'],
    ['a size too large for a number', '<svg width="1e400" height="10">'],
    ['a viewBox too thin to give a finite height', '<svg width="10" viewBox="0 0 1e-320 1">'],
    ['a size of 60,000 digits', `<svg width="${'1'.repeat(60_000)}" height="2">`],
  ])('finds no drawable size in %s', (_name, tag) => {
    expect(svgSize(tag)).toBeNull();
  });

  it('reads a size of 65,000 blanks and one letter in linear time', () => {
    // The main process reads this value from an untrusted file; a pattern that backtracks takes over a second here.
    const started = performance.now();
    expect(svgSize(`<svg width="${' '.repeat(65_000)}x" height="40">`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(250);
  });
});

describe('rasterSize', () => {
  it.each([
    ['raises a small icon to the width of the design space', { width: 40, height: 20 }, { width: 1320, height: 660 }],
    ['keeps a drawing of the design space at its own size', { width: 1320, height: 2868 }, { width: 1320, height: 2868 }],
    ['keeps a drawing between the two at its own size', { width: 2000, height: 1500 }, { width: 2000, height: 1500 }],
    ['lowers a large drawing to the height of the design space', { width: 10_000, height: 5000 }, { width: 2868, height: 1434 }],
    ['keeps at least one pixel on a thin side', { width: 5000, height: 1 }, { width: 2868, height: 1 }],
  ])('%s', (_name, size, raster) => {
    expect(rasterSize(size)).toEqual(raster);
  });

  it('finds no drawable size when the thin side would be under half a pixel', () => {
    expect(rasterSize({ width: 10_000, height: 1 })).toBeNull();
  });
});

describe('drawingWindow', () => {
  it.each([
    ['the largest square', { width: 2868, height: 2868 }, { width: 320, height: 320, factor: 9 }],
    ['the smallest square', { width: 1320, height: 1320 }, { width: 280, height: 280, factor: 5 }],
    ['a phone screen', { width: 1320, height: 2868 }, { width: 160, height: 320, factor: 9 }],
    ['a picture one pixel high', { width: 2868, height: 1 }, { width: 320, height: 160, factor: 9 }],
  ])('gives %s a small window and a whole factor', (_name, raster, expected) => {
    expect(drawingWindow(raster)).toEqual(expected);
  });

  it('leaves room for the one CSS pixel of the mark past a picture of any size, in a window between 160 and 320 on a side', () => {
    // Every size the picture can have, both ways up; millions of pairs, so faults are counted rather than each one asserted.
    const faults: string[] = [];
    for (let longest: number = rasterSide.min; longest <= rasterSide.max; longest += 1) {
      for (let shortest = 1; shortest <= longest; shortest += 1) {
        for (const picture of [{ width: longest, height: shortest }, { width: shortest, height: longest }]) {
          const { width, height, factor } = drawingWindow(picture);
          const inBounds = Math.min(width, height) >= 160 && Math.max(width, height) <= 320 && width % 20 === 0 && height % 20 === 0;
          const roomForMark = width * factor >= picture.width + factor && height * factor >= picture.height + factor;
          // The top of the frame's last column, which tells a frame with the drawing from a blank one.
          const spareIsFree = width * factor - 1 >= picture.width && height * factor - factor > 0;
          if (!inBounds || !roomForMark || !spareIsFree || !Number.isInteger(factor)) faults.push(`${String(picture.width)}x${String(picture.height)}`);
        }
      }
    }
    expect(faults.length, `the first of them: ${faults.slice(0, 5).join(', ')}`).toBe(0);
  });
});

describe('frameFault', () => {
  type Pixel = [number, number, number, number];
  const clear: Pixel = [0, 0, 0, 0];
  const black: Pixel = [0, 0, 0, 255];
  const orange: Pixel = [12, 89, 232, 255];
  const picture = { width: 1599, height: 1599 };
  const view = drawingWindow(picture);
  const whole = { width: view.width * view.factor, height: view.height * view.factor };
  const frame = (size: { width: number; height: number }, at: (x: number, y: number) => Pixel) => ({
    getSize: () => size,
    crop: ({ x, y }: { x: number; y: number }) => ({ toBitmap: () => Uint8Array.from(at(x, y)) }),
  });

  it.each([
    ['clear', clear],
    ['white', [255, 255, 255, 255]],
    ['black', black],
    ['orange', orange],
    ['half clear black', [0, 0, 0, 128]],
    ['half clear white', [128, 128, 128, 128]],
    ['nearly clear black', [0, 0, 0, 1]],
  ] satisfies [string, Pixel][])('finds a frame that is %s all over flat', (_name, pixel) => {
    expect(frameFault(frame(whole, () => pixel), view)).toBe(`flat ${pixel.join()}`);
  });

  it.each([
    ['the mark over white', black, [255, 255, 255, 255]],
    ['the mark over a nearly clear white', black, [1, 1, 1, 1]],
    ['a white last corner over nothing', [255, 255, 255, 255], clear],
    ['a half clear black last corner', [0, 0, 0, 128], clear],
  ] satisfies [string, Pixel, Pixel][])('finds no mark in %s', (_name, corner, rest) => {
    expect(frameFault(frame(whole, (x, y) => (x >= whole.width - view.factor && y >= whole.height - view.factor ? corner : rest)), view)).toBe(`no mark: ${corner.join()} beside ${rest.join()}`);
  });

  it('names the size of a frame that is not as large as its window', () => {
    expect(frameFault(frame({ width: whole.width, height: 700 }, () => clear), view)).toBe(`wrong size ${String(whole.width)}x700`);
  });

  it('takes a marked frame that is not as large as its window, as it is refused for its size', () => {
    expect(frameFault(frame({ width: 700, height: whole.height }, (_x, y) => (y >= whole.height - view.factor ? black : orange)), view)).toBeNull();
  });

  it('finds nothing wrong in the frame of a picture of any longest side that is opaque to its edges and runs on to the end of the frame', () => {
    const faults: string[] = [];
    for (let longest: number = rasterSide.min; longest <= rasterSide.max; longest += 1) {
      for (const shortest of [1, 700, longest - 1, longest]) {
        for (const [width, height] of [[longest, shortest], [shortest, longest]] as const) {
          const window = drawingWindow({ width, height });
          const size = { width: window.width * window.factor, height: window.height * window.factor };
          const isMark = (x: number, y: number): boolean => x >= size.width - window.factor && y >= size.height - window.factor;
          // The page scales a drawing by its width, so a thin one can run on below the picture.
          const fault = frameFault(frame(size, (x, y) => (x < width ? orange : isMark(x, y) ? black : clear)), window);
          if (fault) faults.push(`${String(width)}x${String(height)}: ${fault}`);
        }
      }
    }
    expect(faults.length, `the first of them: ${faults.slice(0, 5).join(', ')}`).toBe(0);
  });
});

describe('describeFaults', () => {
  it('lists each reason with its number of frames', () => {
    expect(describeFaults(new Map([['flat 0,0,0,0', 2], ['wrong size 1400x700', 1]]))).toBe('2 flat 0,0,0,0; 1 wrong size 1400x700');
  });

  it('says so when no frame came', () => {
    expect(describeFaults(new Map())).toBe('none');
  });

  it('stays short and counts every frame when an animated drawing gives hundreds of reasons', () => {
    const faults = new Map(Array.from({ length: 300 }, (_, k) => [`no mark: 255,255,255,${String(k)} beside 255,255,255,255`, 2]));
    const text = describeFaults(faults);
    expect(text.length).toBeLessThan(300);
    expect(text).toMatch(/^2 no mark: 255,255,255,0 beside 255,255,255,255; .*; 592 for other reasons$/);
  });
});
