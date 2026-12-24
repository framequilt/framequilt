import { describe, expect, it } from 'vitest';
import { contrastRatio, parseHex, relativeLuminance } from '../../../src/shared/colour';

describe('parseHex', () => {
  it.each([
    ['#ff8000', { r: 255, g: 128, b: 0 }],
    ['#FF8000', { r: 255, g: 128, b: 0 }],
    ['#f80', { r: 255, g: 136, b: 0 }],
  ])('reads %s', (hex, rgb) => {
    expect(parseHex(hex)).toEqual(rgb);
  });

  it.each(['ff8000', '#ff80', '#gg0000', '#ff800000', ''])('rejects %j', (hex) => {
    expect(parseHex(hex)).toBeNull();
  });
});

describe('relativeLuminance', () => {
  it.each([
    [{ r: 0, g: 0, b: 0 }, 0],
    [{ r: 255, g: 255, b: 255 }, 1],
    [{ r: 255, g: 0, b: 0 }, 0.2126],
    [{ r: 0, g: 255, b: 0 }, 0.7152],
    [{ r: 0, g: 0, b: 255 }, 0.0722],
  ])('of %o is %d', (rgb, luminance) => {
    expect(relativeLuminance(rgb)).toBeCloseTo(luminance, 4);
  });
});

describe('contrastRatio', () => {
  const white = { r: 255, g: 255, b: 255 };
  const black = { r: 0, g: 0, b: 0 };

  it('is 21 for black on white', () => {
    expect(contrastRatio(black, white)).toBeCloseTo(21, 5);
  });

  it('is 1 for a colour on itself', () => {
    expect(contrastRatio(white, white)).toBe(1);
  });

  it('does not depend on argument order', () => {
    const grey = { r: 0x77, g: 0x77, b: 0x77 };
    expect(contrastRatio(grey, white)).toBe(contrastRatio(white, grey));
  });

  it('puts #767676 on white just above 4.5 and #777777 just below', () => {
    expect(contrastRatio({ r: 0x76, g: 0x76, b: 0x76 }, white)).toBeCloseTo(4.54, 2);
    expect(contrastRatio({ r: 0x77, g: 0x77, b: 0x77 }, white)).toBeCloseTo(4.48, 2);
  });
});
