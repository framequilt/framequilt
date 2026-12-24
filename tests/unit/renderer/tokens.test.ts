import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, parseHex } from '../../../src/shared/colour';

const css = readFileSync(join(import.meta.dirname, '../../../src/renderer/styles/tokens.css'), 'utf8');
const [darkPart = '', lightPart = ''] = css.split('@media (prefers-color-scheme: light)');

const tokens = (part: string): Map<string, string> => {
  const block = /:root\s*\{([^}]*)\}/.exec(part)?.[1] ?? '';
  return new Map([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name = '', value = '']) => [name, value.trim()]));
};

const schemes = { dark: tokens(darkPart), light: tokens(lightPart) };

const ratio = (scheme: Map<string, string>, fg: string, bg: string): number => {
  const a = parseHex(scheme.get(fg) ?? '');
  const b = parseHex(scheme.get(bg) ?? '');
  if (!a || !b) throw new Error(`--${fg} or --${bg} is missing or not a hex colour`);
  return contrastRatio(a, b);
};

describe.each(Object.entries(schemes))('%s tokens', (_name, scheme) => {
  it.each([
    ['text', 'bg'],
    ['text', 'surface'],
    ['text', 'surface-raised'],
    ['text-muted', 'bg'],
    ['text-muted', 'surface'],
    ['accent-text', 'accent'],
  ])('keep --%s on --%s at 4.5:1 or more', (fg, bg) => {
    expect(ratio(scheme, fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  // control-border on bg also covers a selected segment against the unselected track around it.
  it.each([
    ['focus-ring', 'bg'],
    ['focus-ring', 'surface'],
    ['control-border', 'bg'],
    ['control-border', 'surface'],
    ['control-border', 'surface-raised'],
  ])('keep --%s on --%s at 3:1 or more', (fg, bg) => {
    expect(ratio(scheme, fg, bg)).toBeGreaterThanOrEqual(3);
  });

  it('define every colour role', () => {
    const roles = ['bg', 'surface', 'surface-raised', 'border', 'control-border', 'text', 'text-muted', 'accent', 'accent-text', 'success', 'warning', 'danger', 'focus-ring'];
    expect(roles.filter((role) => !parseHex(scheme.get(role) ?? ''))).toEqual([]);
  });
});
