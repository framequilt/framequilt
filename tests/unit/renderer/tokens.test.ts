import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { contrastRatio, parseHex } from '../../../src/shared/colour';

const css = readFileSync(join(import.meta.dirname, '../../../src/renderer/styles/tokens.css'), 'utf8');
const [darkPart = '', lightPart = ''] = css.split('@media (prefers-color-scheme: light)');

const tokens = (part: string): Map<string, string> => {
  const block = /:root\s*\{([^}]*)\}/.exec(part)?.[1] ?? '';
  return new Map([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name = '', value = '']) => [name, value.trim()]));
};

const schemes = { dark: tokens(darkPart), light: tokens(lightPart) };

// RGBA pixels of an 8-bit RGBA PNG whose rows all use filter type 0, as the checkerboard tiles are written.
const pngPixels = (file: string): { width: number; pixel: (x: number, y: number) => number[] } => {
  const bytes = readFileSync(join(import.meta.dirname, '../../../src/renderer/assets', file));
  const data: Buffer[] = [];
  let width = 0;
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (type === 'IHDR') width = bytes.readUInt32BE(at + 8);
    if (type === 'IDAT') data.push(bytes.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(data));
  const row = width * 4 + 1;
  return {
    width,
    pixel: (x, y) => {
      if (raw[y * row] !== 0) throw new Error(`${file}: row ${String(y)} is filtered`);
      return [...raw.subarray(y * row + 1 + x * 4, y * row + 5 + x * 4)];
    },
  };
};

const ratio = (scheme: Map<string, string>, fg: string, bg: string): number => {
  const a = parseHex(scheme.get(fg) ?? '');
  const b = parseHex(scheme.get(bg) ?? '');
  if (!a || !b) throw new Error(`--${fg} or --${bg} is missing or not a hex colour`);
  return contrastRatio(a, b);
};

describe.each(Object.entries(schemes))('%s tokens', (name, scheme) => {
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

  it('paint the thumbnail checkerboard in --text-muted at 9 percent alpha', () => {
    const { width, pixel } = pngPixels(`checker-${name}.png`);
    const muted = parseHex(scheme.get('text-muted') ?? '');
    const square = [muted?.r, muted?.g, muted?.b, Math.round(0.09 * 255)];
    expect(width).toBe(12);
    expect([pixel(6, 0), pixel(0, 6), pixel(11, 5)]).toEqual([square, square, square]);
    expect([pixel(0, 0), pixel(6, 6), pixel(11, 11)].map((rgba) => rgba[3])).toEqual([0, 0, 0]);
  });

  it('define every colour role', () => {
    const roles = ['bg', 'surface', 'surface-raised', 'border', 'control-border', 'text', 'text-muted', 'accent', 'accent-text', 'success', 'warning', 'danger', 'focus-ring'];
    expect(roles.filter((role) => !parseHex(scheme.get(role) ?? ''))).toEqual([]);
  });
});
