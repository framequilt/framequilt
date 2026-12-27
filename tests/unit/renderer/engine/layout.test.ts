import { describe, expect, it } from 'vitest';
import { layoutText, type LayoutInput } from '../../../../src/renderer/engine/layout';
import { parseMarkup, type Run } from '../../../../src/renderer/engine/markup';

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
// Each grapheme is half the font size wide.
const measure = (text: string, _style: unknown, fontSize: number): number => [...graphemes.segment(text)].length * 0.5 * fontSize;

const layout = (source: string | Run[], overrides: Partial<LayoutInput> = {}) =>
  layoutText({
    runs: typeof source === 'string' ? parseMarkup(source) : source,
    width: 1000,
    height: 1000,
    fontSize: 10,
    lineHeight: 1.2,
    letterSpacing: 0,
    autoFit: false,
    direction: 'ltr',
    align: 'left',
    uppercase: false,
    measure,
    ...overrides,
  });

const lineTexts = (result: ReturnType<typeof layoutText>): string[] => result.lines.map((line) => line.map((segment) => segment.text).join(''));

describe('layoutText wrapping', () => {
  it('wraps at spaces and places baselines one line height apart', () => {
    const result = layout('aaa bbb ccc', { width: 40 });
    expect(result.lines).toEqual([
      [{ x: 0, y: 9, width: 35, text: 'aaa bbb', style: 'base' }],
      [{ x: 0, y: 21, width: 15, text: 'ccc', style: 'base' }],
    ]);
    expect(result).toMatchObject({ fontSize: 10, overflow: false });
  });

  it('breaks a word wider than the box between graphemes', () => {
    expect(lineTexts(layout('abcdefghij', { width: 20 }))).toEqual(['abcd', 'efgh', 'ij']);
  });

  it('keeps a combined grapheme whole when breaking a long word', () => {
    expect(lineTexts(layout('ae\u0301bc', { width: 10 }))).toEqual(['ae\u0301', 'bc']);
  });

  it('breaks text without spaces between words, not inside them', () => {
    expect(lineTexts(layout('吾輩は猫である', { width: 15 }))).toEqual(['吾輩は', '猫で', 'ある']);
  });

  it('does not count trailing spaces toward the line width', () => {
    const result = layout('aaa    bbb', { width: 15, align: 'right' });
    expect(lineTexts(result)).toEqual(['aaa', 'bbb']);
    expect(result.lines[0]?.[0]).toMatchObject({ x: 0, width: 15 });
  });

  it('keeps a line break from the source and an empty line between', () => {
    const result = layout('a\n\nb');
    expect(lineTexts(result)).toEqual(['a', '', 'b']);
    expect(result.lines[2]?.[0]?.y).toBe(33);
  });

  it('keeps punctuation with the word before it', () => {
    expect(lineTexts(layout('aa, bb', { width: 15 }))).toEqual(['aa,', 'bb']);
  });

  it.each([
    ['a bracket', 'see (note) here', ['see', '(note)', 'here']],
    ['a quote', 'see \u201cnote\u201d here', ['see', '\u201cnote\u201d', 'here']],
  ])('keeps %s that opens a word with that word', (_name, source, lines) => {
    expect(lineTexts(layout(source, { width: 30 }))).toEqual(lines);
  });

  it('splits a line into segments by style and keeps a style across a wrap', () => {
    const result = layout('a *bb cc* d', { width: 25 });
    expect(result.lines.map((line) => line.map(({ text, style }) => [text, style]))).toEqual([
      [['a ', 'base'], ['bb', 'highlight']],
      [['cc', 'highlight'], [' d', 'base']],
    ]);
  });
});

describe('layoutText font metrics', () => {
  it('centres the font ascent and descent in each line box when metrics are given', () => {
    const result = layout('aaa bbb', { width: 15, metrics: { ascent: 0.75, descent: 0.25 } });
    expect(result.lines.map((line) => line[0]?.y)).toEqual([8.5, 20.5]);
  });
});

describe('layoutText line limits and auto-fit', () => {
  it('flags overflow past maxLines without auto-fit', () => {
    const result = layout('aaa bbb ccc', { width: 15, maxLines: 2 });
    expect(result.lines).toHaveLength(3);
    expect(result).toMatchObject({ fontSize: 10, overflow: true });
  });

  it('flags overflow past the box height without auto-fit', () => {
    expect(layout('aaa bbb', { width: 15, height: 20 }).overflow).toBe(true);
  });

  it('keeps the requested size when the text already fits', () => {
    expect(layout('aaa bbb ccc', { width: 15, maxLines: 3, autoFit: true })).toMatchObject({ fontSize: 10, overflow: false });
  });

  it('shrinks to the largest half-unit size that fits the height', () => {
    const result = layout('aaa bbb ccc', { width: 35, height: 12, autoFit: true });
    expect(result).toMatchObject({ fontSize: 6, overflow: false });
    expect(lineTexts(result)).toEqual(['aaa bbb ccc']);
  });

  it('shrinks to fit maxLines', () => {
    const result = layout('aaa bbb ccc', { width: 35, maxLines: 1, autoFit: true });
    expect(result).toMatchObject({ fontSize: 6, overflow: false });
  });

  it('stops at 40% of the requested size and flags overflow', () => {
    const result = layout('aaa bbb ccc', { width: 5, height: 12, autoFit: true });
    expect(result).toMatchObject({ fontSize: 4, overflow: true });
  });

  it('rounds the minimum up to the half-unit grid', () => {
    expect(layout('aaa bbb ccc', { fontSize: 7, width: 1, height: 1, autoFit: true }).fontSize).toBe(3);
  });

  it.each([
    ['in step with', 0],
    ['almost in step with', 5e-5],
  ])('measures at the requested size and the two around the answer only when widths grow %s the size', (_name, change) => {
    const sizes = new Set<number>();
    const result = layout('Plan every week in one calm glance and share it with the whole team', {
      fontSize: 119,
      height: 400,
      letterSpacing: -0.01,
      autoFit: true,
      measure: (text, style, fontSize) => {
        sizes.add(fontSize);
        return measure(text, style, fontSize) * (fontSize < 119 ? 1 + change : 1);
      },
    });
    expect(result.overflow).toBe(false);
    expect([...sizes].sort((one, other) => one - other)).toEqual([result.fontSize, result.fontSize + 0.5, 119]);
  });

  it.each([
    ['faster', 130, 0.004],
    ['slower', 130, -0.002],
    ['slower', 70, -0.002],
  ])('shrinks to the largest size that fits when widths grow %s than the size in a box %i high', (_name, height, bend) => {
    const input = {
      fontSize: 60,
      height,
      measure: (text: string, style: unknown, fontSize: number) => measure(text, style, fontSize) * (1 + bend * fontSize),
    };
    const source = 'Plan every week in one calm glance and share it with the whole team';
    const { fontSize, overflow } = layout(source, { ...input, autoFit: true });
    expect(overflow).toBe(false);
    expect(fontSize).toBeLessThan(60);
    expect(layout(source, { ...input, fontSize: fontSize + 0.5 }).overflow).toBe(true);
  });

  it.each([
    ['a little wider', 1e-5, 150, 29.5],
    ['a little narrower', -1e-5, 149.999, 30],
  ])('trusts the real widths when they are %s than the scaled ones', (_name, change, width, fontSize) => {
    const result = layout('abcdefghij', {
      fontSize: 60,
      width,
      maxLines: 1,
      autoFit: true,
      measure: (text, _style, size) => measure(text, 'base', size) * (size < 60 ? 1 + change : 1),
    });
    expect(result).toMatchObject({ fontSize, overflow: false });
  });

  // An emoji font draws every size at a whole one, so with tight spacing a size can fit although a smaller one does not.
  it.each([
    ['up', 60, 153.6, 31, false],
    ['up', 61.25, 120.05, 24.5, true],
    ['up', 1000, 3840, 799, false],
    ['down', 60, 134.35, 28.5, false],
  ])('searches in full when a font rounds sizes %s: size %f, box %f', (way, requested, width, fontSize, overflow) => {
    const round = way === 'up' ? Math.ceil : Math.floor;
    const result = layout('⭐⭐⭐⭐⭐', {
      fontSize: requested,
      width,
      height: 2000,
      letterSpacing: -0.05,
      maxLines: 1,
      autoFit: true,
      measure: (text, _style, size) => [...graphemes.segment(text)].length * round(size),
    });
    expect(result).toMatchObject({ fontSize, overflow });
  });

  // Invisible characters add no width but take the tight spacing, so 43 fits although 40 does not.
  it('keeps the smallest size when that size does not fit', () => {
    const result = layout('aaaaa  \u2060\u200e\u200eaaa', {
      fontSize: 100,
      width: 54.18,
      letterSpacing: -0.05,
      maxLines: 4,
      autoFit: true,
      measure: (text, style, size) => measure(text.replace(/\p{Cf}/gu, ''), style, size),
    });
    expect(result).toMatchObject({ fontSize: 40, overflow: true });
  });
});

describe('layoutText alignment', () => {
  it.each([
    ['ltr', 'left', 0],
    ['ltr', 'center', 15],
    ['ltr', 'right', 30],
    ['ltr', 'start', 0],
    ['ltr', 'end', 30],
    ['rtl', 'left', 0],
    ['rtl', 'center', 15],
    ['rtl', 'right', 30],
    ['rtl', 'start', 30],
    ['rtl', 'end', 0],
  ] as const)('places a %s line aligned %s at x %d', (direction, align, x) => {
    expect(layout('ab', { width: 40, direction, align }).lines[0]?.[0]?.x).toBe(x);
  });

  it.each([
    ['ltr', [0, 15]],
    ['rtl', [25, 15]],
  ] as const)('places segments of a %s line in logical order from its start edge', (direction, xs) => {
    const line = layout('ab *cd*', { width: 40, direction, align: 'start' }).lines[0] ?? [];
    expect(line.map((segment) => [segment.text, segment.x])).toEqual([
      ['ab ', xs[0]],
      ['cd', xs[1]],
    ]);
  });
});

describe('layoutText letter spacing and case', () => {
  it('adds letter spacing between graphemes and not after the last one', () => {
    const line = layout('ab*c*', { letterSpacing: 0.1 }).lines[0] ?? [];
    expect(line.map(({ x, width }) => ({ x, width }))).toEqual([
      { x: 0, width: 11 },
      { x: 12, width: 5 },
    ]);
  });

  it('counts letter spacing when wrapping', () => {
    expect(lineTexts(layout('abc', { width: 16, letterSpacing: 0.1 }))).toEqual(['ab', 'c']);
  });

  it('upper-cases every run when asked', () => {
    expect(lineTexts(layout('*go* now', { uppercase: true }))).toEqual(['GO NOW']);
  });
});
