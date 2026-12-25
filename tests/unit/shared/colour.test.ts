import { describe, expect, it } from 'vitest';
import { contrastRatio, formatCss, formatHex, hslToRgb, parseColour, parseHex, readHex, relativeLuminance, rgbToHsl } from '../../../src/shared/colour';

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

describe('parseColour', () => {
  it.each([
    ['#f80', { r: 255, g: 136, b: 0, a: 1 }],
    ['#FF8000', { r: 255, g: 128, b: 0, a: 1 }],
    ['#ff800080', { r: 255, g: 128, b: 0, a: 128 / 255 }],
    ['#00000000', { r: 0, g: 0, b: 0, a: 0 }],
    ['#FFFFFFFF', { r: 255, g: 255, b: 255, a: 1 }],
  ])('reads %s', (hex, value) => {
    expect(parseColour(hex)).toEqual({ ok: true, value });
  });

  it.each(['ff8000', '#ff80', '#ff80000', '#gg000000', '#ff8000000', 'rgb(0,0,0)', ' #ff8000', ''])('fails without throwing for %j', (hex) => {
    expect(parseColour(hex)).toEqual({ ok: false, error: { code: 'invalid-colour' } });
  });
});

describe('formatCss', () => {
  it.each([
    [{ r: 255, g: 128, b: 0, a: 1 }, 'rgb(255, 128, 0)'],
    [{ r: 255, g: 128, b: 0, a: 128 / 255 }, 'rgba(255, 128, 0, 0.502)'],
    [{ r: 0, g: 0, b: 0, a: 0 }, 'rgba(0, 0, 0, 0)'],
    [{ r: 12.6, g: -4, b: 300, a: 0.25 }, 'rgba(13, 0, 255, 0.25)'],
    [{ r: 1, g: 2, b: 3, a: 1.5 }, 'rgb(1, 2, 3)'],
    [{ r: 1, g: 2, b: 3, a: 0.0001 }, 'rgba(1, 2, 3, 0)'],
    [{ r: Number.NaN, g: Infinity, b: -Infinity, a: 0.5 }, 'rgba(0, 0, 0, 0.5)'],
    [{ r: 1, g: 2, b: 3, a: Number.NaN }, 'rgba(1, 2, 3, 0)'],
  ])('writes %o as %s', (colour, css) => {
    expect(formatCss(colour)).toBe(css);
  });

  it('writes a parsed eight-digit colour back with its alpha', () => {
    const parsed = parseColour('#3366cc33');
    expect(parsed.ok && formatCss(parsed.value)).toBe('rgba(51, 102, 204, 0.2)');
  });
});

describe('rgbToHsl and hslToRgb', () => {
  it.each([
    [{ r: 255, g: 0, b: 0 }, { h: 0, s: 100, l: 50 }],
    [{ r: 0, g: 255, b: 0 }, { h: 120, s: 100, l: 50 }],
    [{ r: 0, g: 0, b: 255 }, { h: 240, s: 100, l: 50 }],
    [{ r: 255, g: 255, b: 255 }, { h: 0, s: 0, l: 100 }],
    [{ r: 0, g: 0, b: 0 }, { h: 0, s: 0, l: 0 }],
    [{ r: 128, g: 128, b: 128 }, { h: 0, s: 0, l: 50.2 }],
    [{ r: 61, g: 90, b: 254 }, { h: 231, s: 99, l: 61.8 }],
  ])('turns %o into %o', (rgb, hsl) => {
    const result = rgbToHsl(rgb);
    expect(result.h).toBeCloseTo(hsl.h, 0);
    expect(result.s).toBeCloseTo(hsl.s, 0);
    expect(result.l).toBeCloseTo(hsl.l, 0);
  });

  it('gives back every colour of a 17-level grid through HSL', () => {
    const levels = Array.from({ length: 17 }, (_, i) => Math.min(255, i * 16));
    for (const r of levels) for (const g of levels) for (const b of levels) expect(hslToRgb(rgbToHsl({ r, g, b }))).toEqual({ r, g, b });
  });

  it('wraps the hue and clamps saturation and lightness', () => {
    expect(hslToRgb({ h: 360, s: 100, l: 50 })).toEqual({ r: 255, g: 0, b: 0 });
    expect(hslToRgb({ h: -120, s: 100, l: 50 })).toEqual({ r: 0, g: 0, b: 255 });
    expect(hslToRgb({ h: 0, s: 150, l: -10 })).toEqual({ r: 0, g: 0, b: 0 });
  });
});

describe('formatHex', () => {
  it.each([
    [{ r: 255, g: 128, b: 0, a: 1 }, '#FF8000'],
    [{ r: 255, g: 128, b: 0, a: 128 / 255 }, '#FF800080'],
    [{ r: 0, g: 0, b: 0, a: 0 }, '#00000000'],
    [{ r: 12.6, g: -4, b: 300, a: 2 }, '#0D00FF'],
  ])('writes %o as %s', (colour, hex) => {
    expect(formatHex(colour)).toBe(hex);
  });

  it.each(['#3D5AFE', '#3D5AFE80', '#00000000', '#FFFFFF'])('round-trips %s through parseColour', (hex) => {
    const parsed = parseColour(hex);
    expect(parsed.ok && formatHex(parsed.value)).toBe(hex);
  });
});

describe('readHex', () => {
  it.each([
    ['#3d5afe', true, '#3D5AFE'],
    ['3D5AFE', true, '#3D5AFE'],
    ['  #3d5afe ', true, '#3D5AFE'],
    ['#38f', true, '#3388FF'],
    ['#3D5AFE80', true, '#3D5AFE80'],
  ])('reads %j as %s', (text, alpha, hex) => {
    const result = readHex(text, alpha);
    expect(result.ok && formatHex(result.value)).toBe(hex);
  });

  it.each([
    ['', 'format'],
    ['#3D5AF', 'format'],
    ['#3D5AFG', 'format'],
    ['red', 'format'],
    ['#3D5AFE8', 'format'],
    ['#3D5AFE80', 'alpha'],
  ])('refuses %j because of its %s when alpha is not allowed', (text, reason) => {
    expect(readHex(text, false)).toEqual({ ok: false, reason });
  });
});
