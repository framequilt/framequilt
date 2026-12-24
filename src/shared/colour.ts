export type Rgb = { r: number; g: number; b: number };

const shortHex = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i;
const longHex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

export const parseHex = (hex: string): Rgb | null => {
  const long = longHex.exec(hex);
  const short = long ? null : shortHex.exec(hex);
  const parts = long?.slice(1) ?? short?.slice(1).map((digit) => digit + digit);
  if (!parts) return null;
  const [r = 0, g = 0, b = 0] = parts.map((part) => Number.parseInt(part, 16));
  return { r, g, b };
};

// WCAG 2.x definition; channels are 0-255 sRGB.
const linear = (channel: number): number => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

export const relativeLuminance = ({ r, g, b }: Rgb): number => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

export const contrastRatio = (a: Rgb, b: Rgb): number => {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
};

/** Alpha is 0 to 1. */
export type Rgba = Rgb & { a: number };
export type ColourResult = { ok: true; value: Rgba } | { ok: false; error: { code: 'invalid-colour' } };

const alphaHex = /^(#[0-9a-f]{6})([0-9a-f]{2})$/i;

export const parseColour = (hex: string): ColourResult => {
  const withAlpha = alphaHex.exec(hex);
  const rgb = parseHex(withAlpha?.[1] ?? hex);
  if (!rgb) return { ok: false, error: { code: 'invalid-colour' } };
  return { ok: true, value: { ...rgb, a: withAlpha?.[2] ? Number.parseInt(withAlpha[2], 16) / 255 : 1 } };
};

const finite = (value: number): number => (Number.isFinite(value) ? value : 0);
const channel = (value: number): number => Math.round(Math.min(255, Math.max(0, finite(value))));

// Alpha keeps three decimals; Number#toString output is fixed by the language spec, so it matches on every platform.
export const formatCss = ({ r, g, b, a }: Rgba): string => {
  const rgb = `${String(channel(r))}, ${String(channel(g))}, ${String(channel(b))}`;
  const alpha = Number(Math.min(1, Math.max(0, finite(a))).toFixed(3));
  return alpha === 1 ? `rgb(${rgb})` : `rgba(${rgb}, ${String(alpha)})`;
};
