import { describe, expect, it } from 'vitest';
import { filterFonts, fontWeights, nearestWeight, userFontName } from '../../../src/renderer/font-picker';

const fonts = [
  { id: 'inter', name: 'Inter', category: 'sans' },
  { id: 'fraunces', name: 'Fraunces', category: 'serif' },
  { id: 'cafe', name: 'Café Ronde', category: 'display' },
  { id: 'mono', name: 'Plain Mono', category: 'mono' },
] as const;

const ids = (query: string, category: Parameters<typeof filterFonts>[2] = 'all') => filterFonts(fonts, query, category).map((font) => font.id);

describe('filterFonts', () => {
  it('keeps every font for an empty search in All', () => {
    expect(ids('')).toEqual(['inter', 'fraunces', 'cafe', 'mono']);
  });

  it('matches part of a family name, ignoring case', () => {
    expect(ids('FRAUN')).toEqual(['fraunces']);
  });

  it('ignores accents in the name and in the search', () => {
    expect(ids('cafe')).toEqual(['cafe']);
    expect(ids('rondé')).toEqual(['cafe']);
  });

  it('ignores spaces around the search', () => {
    expect(ids('  inter ')).toEqual(['inter']);
  });

  it('keeps only the chosen category', () => {
    expect(ids('', 'serif')).toEqual(['fraunces']);
    expect(ids('in', 'mono')).toEqual(['mono']);
  });

  it('gives nothing when no name matches', () => {
    expect(ids('zzz')).toEqual([]);
  });
});

describe('nearestWeight', () => {
  const single = { files: [{ weight: '400' }, { weight: '400' }] };
  const range = { files: [{ weight: '400 800' }] };
  const pair = { files: [{ weight: '400' }, { weight: '700' }] };

  it.each([
    ['a single-weight family', single, 700, 400],
    ['a variable family, inside its range', range, 650, 650],
    ['a variable family, above its range', range, 900, 800],
    ['a variable family, below its range', range, 100, 400],
    ['a two-weight family, near the lighter', pair, 500, 400],
    ['a two-weight family, near the heavier', pair, 600, 700],
    ['a two-weight family, exactly between, takes the heavier', pair, 550, 700],
  ])('gives the nearest weight in %s', (_name, font, weight, expected) => {
    expect(nearestWeight(font, weight)).toBe(expected);
  });
});

describe('fontWeights', () => {
  it.each<[string, string[], number[]]>([
    ['a single static face', ['400'], [400]],
    ['two static faces, listed once each', ['700', '400', '400'], [400, 700]],
    ['a variable face, in steps of 100', ['300 700'], [300, 400, 500, 600, 700]],
    ['a variable face that ends between steps', ['250 520'], [250, 300, 400, 500, 520]],
  ])('lists the weights of %s', (_name, weights, expected) => {
    expect(fontWeights({ files: weights.map((weight) => ({ weight })) })).toEqual(expected);
  });
});

describe('userFontName', () => {
  const unnamed = 'Imported font';
  it.each([
    ['Hand Note.woff2', 'Hand Note'],
    ['Hand Note.png', 'Hand Note'],
    ['Brand.Display.ttf', 'Brand.Display'],
    ['No extension', 'No extension'],
    ['.woff2', '.woff2'],
    ['.Handwriting', '.Handwriting'],
    ['   .ttf', '.ttf'],
    ['   ', unnamed],
    ['', unnamed],
    ['\u202E\u202E', unnamed],
    ['\u202E\u202E.ttf', '.ttf'],
    ['\u200B', unnamed],
    ['\u2066\u200F\uFEFF\u0007\u061C ', unnamed],
    ['Hand\u202Egnp.ttf', 'Handgnp'],
    ['\uE000Hand\u{F0001} Note.ttf', 'Hand Note'],
    ['خط اليد.ttf', 'خط اليد'],
    ['می\u200Cخواهم.ttf', 'می\u200Cخواهم'],
    ['\u{1F468}\u200D\u{1F469}\u200D\u{1F467}.ttf', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'],
    ['\u200C\u200D\u200C', unnamed],
  ])('names %j as %j', (name, shown) => {
    expect(userFontName({ name }, unnamed)).toBe(shown);
  });

  it('uses the given words without a stored name', () => {
    expect(userFontName({}, unnamed)).toBe(unnamed);
  });
});
