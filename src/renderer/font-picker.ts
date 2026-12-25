import type { FontCategory } from './assets/fonts/fonts';

export type CategoryFilter = FontCategory | 'all';

/** Lower case with accents removed, so a search ignores both. */
export const fold = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** The fonts of `category` whose name contains `query`, with case and accents ignored; table order is kept. */
export const filterFonts = <F extends { name: string; category: FontCategory }>(fonts: readonly F[], query: string, category: CategoryFilter): F[] => {
  const needle = fold(query.trim());
  return fonts.filter((font) => (category === 'all' || font.category === category) && fold(font.name).includes(needle));
};

/** The weight closest to `weight` that the family's files provide, the heavier one on a tie, so nothing draws as synthetic bold. */
export const nearestWeight = (font: { files: readonly { weight: string }[] }, weight: number): number => {
  let best = weight;
  let distance = Number.POSITIVE_INFINITY;
  for (const file of font.files) {
    const [min = 400, max = min] = file.weight.split(' ').map(Number);
    const candidate = Math.min(max, Math.max(min, weight));
    const gap = Math.abs(candidate - weight);
    if (gap < distance || (gap === distance && candidate > best)) [best, distance] = [candidate, gap];
  }
  return best;
};
