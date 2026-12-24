import { describe, expect, it } from 'vitest';
import type { Locale, TextLayer } from '../../../../src/shared/model/types';
import { fontStack, textSource } from '../../../../src/renderer/engine/text';

const locales: Locale[] = [
  { code: 'en', label: 'English', dir: 'ltr', isDefault: true },
  { code: 'he', label: 'Hebrew', dir: 'rtl', isDefault: false },
  { code: 'tr', label: 'Turkish', dir: 'ltr', isDefault: false },
  { code: 'de', label: 'German', dir: 'ltr', isDefault: false },
];

const layer = (content: Record<string, string>, uppercase = false): Pick<TextLayer, 'content' | 'uppercase'> => ({ content, uppercase });

describe('textSource', () => {
  it('reads the text of the requested locale with its direction', () => {
    expect(textSource(layer({ en: 'Hi', he: '*שלום* עולם' }), locales, 'he')).toEqual({
      runs: [
        { text: 'שלום', style: 'highlight' },
        { text: ' עולם', style: 'base' },
      ],
      direction: 'rtl',
      fallback: false,
    });
  });

  it('falls back to the default locale text and direction when the locale has none', () => {
    expect(textSource(layer({ en: 'Plan _now_' }), locales, 'he')).toEqual({
      runs: [
        { text: 'Plan ', style: 'base' },
        { text: 'now', style: 'accent' },
      ],
      direction: 'ltr',
      fallback: true,
    });
  });

  it('returns null when neither the locale nor the default locale has text', () => {
    expect(textSource(layer({ de: 'Hallo' }), locales, 'he')).toBeNull();
  });

  it.each([
    ['tr', 'istanbul *iyi*', ['İSTANBUL ', 'İYİ']],
    ['en', 'istanbul *iyi*', ['ISTANBUL ', 'IYI']],
    ['de', 'straße', ['STRASSE']],
  ])('upper-cases %s text with that locale’s rules', (code, text, expected) => {
    expect(textSource(layer({ [code]: text }, true), locales, code)?.runs.map((run) => run.text)).toEqual(expected);
  });
});

describe('fontStack', () => {
  it.each([
    ['inter', '"inter", "noto-sans-arabic", sans-serif'],
    ['noto-sans-arabic', '"noto-sans-arabic", "inter", sans-serif'],
    ['harbour-serif', '"harbour-serif", "inter", "noto-sans-arabic", sans-serif'],
  ])('puts %s first, then the bundled fonts, then the system font', (fontId, stack) => {
    expect(fontStack(fontId)).toBe(stack);
  });
});
