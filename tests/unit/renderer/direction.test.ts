import { describe, expect, it } from 'vitest';
import { textDirection } from '../../../src/renderer/direction';

describe('textDirection', () => {
  it.each(['ar', 'he', 'fa', 'ur', 'ps', 'yi', 'dv', 'ckb', 'ar-EG', 'HE-il', 'az-Arab', 'pa-Arab-PK'])('is rtl for %s', (language) => {
    expect(textDirection(language)).toBe('rtl');
  });

  it.each(['en', 'en-US', 'fr', 'de-CH', 'ja', 'zh-Hant-TW', 'az-Latn', 'ku-Latn', 'arn', 'heb'])('is ltr for %s', (language) => {
    expect(textDirection(language)).toBe('ltr');
  });
});
