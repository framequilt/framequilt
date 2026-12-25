import { describe, expect, it } from 'vitest';
import { filterFonts, nearestWeight } from '../../../src/renderer/font-picker';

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
