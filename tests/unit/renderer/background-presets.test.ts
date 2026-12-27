import { describe, expect, it } from 'vitest';
import { validateProject } from '../../../src/main/validation/project';
import { backgroundPresets, matchPresets } from '../../../src/renderer/background-presets';
import en from '../../../src/shared/locales/en.json';
import { createBlankProject } from '../../../src/shared/model/blank';
import { backgroundInRange } from '../../../src/shared/ranges';

const catalog: Record<string, string> = en;
const nameOf = (key: string): string => catalog[key] ?? key;
const style = (fill: (typeof backgroundPresets)[number]['fill']): string => (fill.type === 'gradient' ? `gradient-${fill.kind}` : fill.type);

describe('background presets', () => {
  it('has at least twelve presets with unique ids and a name in the catalog', () => {
    expect(backgroundPresets.length).toBeGreaterThanOrEqual(12);
    expect(new Set(backgroundPresets.map((preset) => preset.id)).size).toBe(backgroundPresets.length);
    for (const preset of backgroundPresets) expect(catalog[preset.name], preset.id).toBeTypeOf('string');
  });

  it.each(backgroundPresets.map((preset) => [preset.id, preset] as const))('%s passes the project schema and the field ranges', (_id, preset) => {
    const blank = createBlankProject('Presets', () => new Date(0), () => crypto.randomUUID());
    const project = { ...blank, slides: blank.slides.map((slide) => ({ ...slide, background: preset.fill })) };
    expect(validateProject(project).ok).toBe(true);
    expect(backgroundInRange(preset.fill)).toBe(true);
  });

  it('covers every drawn style, each with and without grain', () => {
    const covered = new Set(backgroundPresets.map((preset) => `${style(preset.fill)} ${preset.fill.grain ? 'grain' : 'clean'}`));
    for (const kind of ['solid', 'gradient-linear', 'gradient-radial', 'mesh', 'pattern']) {
      expect(covered, kind).toContain(`${kind} grain`);
      expect(covered, kind).toContain(`${kind} clean`);
    }
  });

  it('finds presets by name ignoring case and accents', () => {
    const [first] = backgroundPresets;
    const name = nameOf(first.name);
    const shouted = name.toUpperCase().replace(/E/g, 'É');
    expect(matchPresets(backgroundPresets, shouted, nameOf).map((preset) => preset.id)).toContain(first.id);
    expect(matchPresets(backgroundPresets, '   ', nameOf)).toEqual(backgroundPresets);
    expect(matchPresets(backgroundPresets, 'no preset has this name', nameOf)).toEqual([]);
  });
});
