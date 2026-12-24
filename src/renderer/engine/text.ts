import type { Locale, TextLayer } from '../../shared/model/types';
import { parseMarkup, type Run } from './markup';

export type TextSource = { runs: Run[]; direction: Locale['dir']; fallback: boolean };

/** Picks the locale's text, or the default locale's when it has none; case and direction follow the text actually shown. */
export const textSource = (layer: Pick<TextLayer, 'content' | 'uppercase'>, locales: readonly Locale[], localeCode: string): TextSource | null => {
  const fallbackCode = locales.find((locale) => locale.isDefault)?.code;
  const ownText = layer.content[localeCode];
  const code = ownText === undefined ? fallbackCode : localeCode;
  const text = code === undefined ? undefined : layer.content[code];
  if (code === undefined || text === undefined) return null;
  const runs = parseMarkup(text).map((run) => (layer.uppercase ? { ...run, text: run.text.toLocaleUpperCase(code) } : run));
  return { runs, direction: locales.find((locale) => locale.code === code)?.dir ?? 'ltr', fallback: code !== localeCode };
};

// Bundled fonts in the order canvas tries them for a glyph the layer's font lacks, before any system font. The font provider registers each.
export const fallbackFontIds = ['inter', 'noto-sans-arabic'];

export const fontStack = (fontId: string): string =>
  [fontId, ...fallbackFontIds.filter((id) => id !== fontId)].map((id) => `"${id}"`).join(', ') + ', sans-serif';
