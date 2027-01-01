import { describe, expect, it } from 'vitest';
import { t, setLanguage } from '../../../../src/main/i18n';
import { catalogOptions } from '../../../../src/shared/locales/catalogs';
import en from '../../../../src/shared/locales/en.json';

describe('catalogOptions', () => {
  it('holds the English catalog under its file name', () => {
    expect(catalogOptions.resources['en']?.translation).toEqual(en);
  });
});

describe('en.json', () => {
  it('gives every counted string its plural forms, so another language can add its own', () => {
    const bare = Object.entries(en).filter(([key, text]) => text.includes('{{count}}') && !/_(one|other)$/.test(key));
    expect(bare).toEqual([]);
    const formsOf = (suffix: string) => Object.keys(en).filter((key) => key.endsWith(suffix)).map((key) => key.slice(0, -suffix.length));
    expect(formsOf('_one').sort()).toEqual(formsOf('_other').sort());
  });
});

describe('t', () => {
  it('writes numbers in the digits of the language and falls back to English text', async () => {
    await setLanguage('ar-EG');
    try {
      expect(t('section.uploads.size', { width: 1320, height: 2868 })).toBe('١٣٢٠ × ٢٨٦٨');
    } finally {
      await setLanguage('en');
    }
    expect(t('section.uploads.size', { width: 1320, height: 2868 })).toBe('1320 × 2868');
  });
});
