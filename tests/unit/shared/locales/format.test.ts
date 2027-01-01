import { describe, expect, it } from 'vitest';
import { formatNumber, formatParts } from '../../../../src/shared/locales/format';

describe('formatNumber', () => {
  it.each([0, -0, 7, -12, 100, 1320, 16384, 1_234_567, 0.05, 1.25, -0.5, 33.333333333333336])('writes %d plainly in English', (value) => {
    expect(formatNumber(value, 'en')).toBe(String(value));
  });

  it('uses the decimal mark of the language', () => {
    expect(formatNumber(1.25, 'de')).toBe('1,25');
  });
});

describe('formatParts', () => {
  it.each([[['Star']], [['Star', 'shape']], [['Star', 'shape', 'hidden', 'locked']]])('separates %j with commas in English', (parts) => {
    expect(formatParts(parts, 'en')).toBe(parts.join(', '));
  });

  it('separates parts as the language does', () => {
    expect(formatParts(['一', '二'], 'zh')).not.toBe('一, 二');
  });
});
