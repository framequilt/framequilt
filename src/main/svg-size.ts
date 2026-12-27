export type PixelSize = { width: number; height: number };

// CSS pixels per unit.
const unitPixels: Record<string, number> = { '': 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6 };
// These leave a side with no size of its own, as in a browser.
const relativeUnits = new Set(['%', 'em', 'ex', 'rem', 'ch', 'vw', 'vh', 'vmin', 'vmax']);
// What a browser gives a replaced element with no size of its own.
const fallback = { width: 300, height: 150 } as const;

/** Raster longest side: the drawing's own, kept within the design space of 1320 x 2868, so a full-slide drawing is sharp at 1:1. */
export const rasterSide = { min: 1320, max: 2868 } as const;

const attributes = (tag: string): Map<string, string> => {
  const found = new Map<string, string>();
  // XML white space only: in the Latin-1 reading of the tag, \s also takes a byte of a non-ASCII name.
  for (const [, name = '', double, single] of tag.matchAll(/[ \t\r\n]([^ \t\r\n=/>]+)[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)')/g)) found.set(name, double ?? single ?? '');
  return found;
};

// Pixels, undefined for no size of its own, or null for a size that cannot be drawn.
const side = (value: string | undefined): number | undefined | null => {
  // One run of blanks before the end: two runs side by side backtrack in quadratic time on a long blank value.
  if (value === undefined || /^\s*(?:auto\s*)?$/i.test(value)) return undefined;
  // A real size is a few characters long; the cap also keeps the pattern off a long value.
  if (value.length > 64) return null;
  const match = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)\s*$/i.exec(value);
  const unit = (match?.[2] ?? '').toLowerCase();
  if (relativeUnits.has(unit)) return undefined;
  const pixels = Number(match?.[1]) * (unitPixels[unit] ?? Number.NaN);
  return Number.isFinite(pixels) && pixels > 0 ? pixels : null;
};

const readSize = (rootTag: string): PixelSize | null => {
  const found = attributes(rootTag);
  const width = side(found.get('width'));
  const height = side(found.get('height'));
  if (width === null || height === null) return null;
  const box = (found.get('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const [boxWidth = 0, boxHeight = 0] = box.length === 4 ? box.slice(2) : [];
  const aspect = boxWidth > 0 && boxHeight > 0 ? boxWidth / boxHeight : undefined;
  if (width !== undefined && height !== undefined) return { width, height };
  if (aspect === undefined) return { width: width ?? fallback.width, height: height ?? fallback.height };
  if (width !== undefined) return { width, height: width / aspect };
  if (height !== undefined) return { width: height * aspect, height };
  return { width: boxWidth, height: boxHeight };
};

/** The drawing's size in CSS pixels from its root start tag: width and height, else the viewBox, else the web's default; null if it has none that can be drawn. */
export const svgSize = (rootTag: string): PixelSize | null => {
  const size = readSize(rootTag);
  // An extreme aspect can push one side past what a number holds.
  return size && Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0 ? size : null;
};

/** The pixel size to draw at: the drawing's aspect, its longest side kept between `rasterSide.min` and `rasterSide.max`; null if a side rounds to nothing. */
export const rasterSize = ({ width, height }: PixelSize): PixelSize | null => {
  const longest = Math.max(width, height);
  const scale = Math.min(rasterSide.max, Math.max(rasterSide.min, longest)) / longest;
  const raster = { width: Math.round(width * scale), height: Math.round(height * scale) };
  return raster.width > 0 && raster.height > 0 ? raster : null;
};

// Sides of the drawing window. A system may shrink a window to the screen, and some have a smallest window; both ends stay clear of that.
// Steps of 20 are whole pixels at display scales in steps of 5%, so no rounding changes the size.
const windowSide = { min: 160, max: 320, step: 20 } as const;

export type DrawingWindow = PixelSize & { factor: number };

/** The window to draw a picture in, the same on every screen, and the pixels per CSS pixel that make its frame cover the picture and the mark past it. */
export const drawingWindow = ({ width, height }: PixelSize): DrawingWindow => {
  // The mark is one CSS pixel, so `factor` pixels each way; the frame has room for the whole of it past the picture on both sides.
  const factor = Math.ceil(Math.max(width, height) / (windowSide.max - 1));
  const side = (pixels: number): number => Math.max(windowSide.min, Math.ceil((pixels + factor) / factor / windowSide.step) * windowSide.step);
  return { width: side(width), height: side(height), factor };
};
