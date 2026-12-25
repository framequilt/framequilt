import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bundledFonts, fontCategories } from '../../../../src/renderer/assets/fonts/fonts';

const fontsDir = join(import.meta.dirname, '../../../../src/renderer/assets/fonts');

describe('bundled font table', () => {
  it('lists at least 24 families with unique ids', () => {
    expect(bundledFonts.length).toBeGreaterThanOrEqual(24);
    expect(new Set(bundledFonts.map((font) => font.id)).size).toBe(bundledFonts.length);
  });

  it.each(bundledFonts.map((font) => [font.id, font] as const))('%s has a known category, a weight range and its own files on disk', (id, font) => {
    expect(fontCategories).toContain(font.category);
    expect(font.weights.min).toBeLessThanOrEqual(font.weights.max);
    expect(font.files.length).toBeGreaterThan(0);
    for (const file of font.files) {
      const path = fileURLToPath(file.url);
      expect(path.startsWith(join(fontsDir, id) + sep)).toBe(true);
      expect(path.endsWith('.woff2')).toBe(true);
      expect(statSync(path).size).toBeGreaterThan(0);
      expect(file.unicodeRange).toMatch(/^U\+[0-9A-F]/);
      const [low = 0, high = low] = file.weight.split(' ').map(Number);
      expect(low).toBeGreaterThanOrEqual(font.weights.min);
      expect(high).toBeLessThanOrEqual(font.weights.max);
    }
  });

  it.each(bundledFonts.map((font) => [font.id, font.licence] as const))('%s ships the SIL Open Font License 1.1 text', (_id, licence) => {
    const path = join(fontsDir, licence);
    expect(existsSync(path)).toBe(true);
    const text = readFileSync(path, 'utf8');
    expect(text).toContain('SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007');
    expect(text).toContain('Permission is hereby granted, free of charge, to any person obtaining');
    expect(text).toContain('5) The Font Software, modified or unmodified, in part or in whole,');
  });

  it('keeps all font files together under 5 MB', () => {
    const bytes = bundledFonts.flatMap((font) => font.files).reduce((sum, file) => sum + statSync(fileURLToPath(file.url)).size, 0);
    expect(bytes).toBeLessThan(5 * 1024 * 1024);
  });
});
