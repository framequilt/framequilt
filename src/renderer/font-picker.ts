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

/** The weights a family's files draw without synthesis: each static weight, and the hundreds inside a variable range plus its ends. */
export const fontWeights = (font: { files: readonly { weight: string }[] }): number[] => {
  const weights = new Set<number>();
  for (const file of font.files) {
    const [min = 400, max = min] = file.weight.split(' ').map(Number);
    weights.add(min).add(max);
    for (let weight = Math.ceil(min / 100) * 100; weight < max; weight += 100) weights.add(weight);
  }
  return [...weights].sort((a, b) => a - b);
};

/** An imported font's name: its file's base name without the last extension, else the whole name, else `unnamed`. */
export const userFontName = (asset: { name?: string }, unnamed: string): string => {
  // Direction, zero-width and control characters would leave an invisible name or reorder the text around it; the joiners stay because scripts and emoji need them.
  const full = asset.name?.replace(/(?![\u200C\u200D])[\p{Cc}\p{Cf}]/gu, '').trim() ?? '';
  const visible = (name: string): boolean => /[\p{L}\p{M}\p{N}\p{P}\p{S}]/u.test(name);
  const base = full.replace(/\.[^.]*$/, '').trim();
  return visible(base) ? base : visible(full) ? full : unnamed;
};
