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

const hexByte = (value: number): string => channel(value).toString(16).padStart(2, '0').toUpperCase();

/** `#RRGGBB`, or `#RRGGBBAA` when the colour is not fully opaque. */
export const formatHex = ({ r, g, b, a }: Rgba): string => {
  const alpha = Math.min(1, Math.max(0, finite(a)));
  return `#${hexByte(r)}${hexByte(g)}${hexByte(b)}${alpha === 1 ? '' : hexByte(alpha * 255)}`;
};

/** Hue in degrees from 0 to 360, saturation and lightness from 0 to 100. */
export type Hsl = { h: number; s: number; l: number };

export const rgbToHsl = ({ r, g, b }: Rgb): Hsl => {
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l: l * 100 };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === red ? ((green - blue) / d + 6) % 6 : max === green ? (blue - red) / d + 2 : (red - green) / d + 4;
  return { h: h * 60, s: s * 100, l: l * 100 };
};

const clamp01 = (value: number): number => Math.min(1, Math.max(0, finite(value)));

/** Channels are rounded to whole 0-255 values; the hue wraps, saturation and lightness are clamped. */
export const hslToRgb = ({ h, s, l }: Hsl): Rgb => {
  const hue = (((finite(h) % 360) + 360) % 360) / 60;
  const light = clamp01(l / 100);
  const chroma = (1 - Math.abs(2 * light - 1)) * clamp01(s / 100);
  const x = chroma * (1 - Math.abs((hue % 2) - 1));
  const sector = Math.floor(hue);
  const [red = 0, green = 0, blue = 0] = [
    [chroma, x, 0],
    [x, chroma, 0],
    [0, chroma, x],
    [0, x, chroma],
    [x, 0, chroma],
    [chroma, 0, x],
  ][sector] ?? [];
  const m = light - chroma / 2;
  return { r: channel((red + m) * 255), g: channel((green + m) * 255), b: channel((blue + m) * 255) };
};

export type HexInput = { ok: true; value: Rgba } | { ok: false; reason: 'format' | 'alpha' };

/** Reads typed hex with or without `#`: three or six digits, or eight with alpha when `allowAlpha`. */
export const readHex = (text: string, allowAlpha: boolean): HexInput => {
  const digits = text.trim().replace(/^#/, '');
  const parsed = /^[0-9a-f]+$/i.test(digits) ? parseColour(`#${digits}`) : null;
  if (!parsed?.ok) return { ok: false, reason: 'format' };
  if (!allowAlpha && digits.length === 8) return { ok: false, reason: 'alpha' };
  return parsed;
};
