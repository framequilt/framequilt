import type { PatternBackground } from '../../shared/model/types';
import { clamp, css, offscreen, type Context2D } from './canvas';
import type { Transform } from './mapping';

// Design units between marks at scale 1.
const cellSize = 48;
// The project schema's scale range; bad content outside it must not flood the canvas with marks.
const minScale = 0.1;
const maxScale = 10;
// Stripes are built as a block of this many rows and copied down the canvas.
const blockSize = 64;
// Dot centres are rounded to this fraction of a pixel, so the dots of a slide share a few small pictures.
const dotSteps = 16;

// Area of a unit pixel where x + y, measured from the pixel's top-left corner, is below `t`.
const areaBelow = (t: number): number => (t <= 0 ? 0 : t >= 2 ? 1 : t <= 1 ? (t * t) / 2 : 1 - ((2 - t) * (2 - t)) / 2);

/** Share of each pixel on the diagonal x + y = n, for n from 0 to count - 1, covered by bands from origin + k * period to that plus width, measured along x + y. */
export const diagonalCoverage = (count: number, origin: number, period: number, width: number): Float64Array => {
  const values = new Float64Array(count);
  for (let n = 0; n < count; n += 1) {
    let sum = 0;
    // A pixel on diagonal n spans x + y from n to n + 2.
    for (let k = Math.floor((n - width - origin) / period); origin + k * period < n + 2; k += 1) {
      const start = origin + k * period;
      sum += areaBelow(start + width - n) - areaBelow(start - n);
    }
    values[n] = sum;
  }
  return values;
};

/** Share of each of `count` pixels, from 0, covered by lines `width` wide centred at origin + k * period. */
export const lineCoverage = (count: number, origin: number, period: number, width: number): Float64Array => {
  const values = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    let sum = 0;
    for (let k = Math.ceil((i - width / 2 - origin) / period); origin + k * period - width / 2 < i + 1; k += 1) {
      const centre = origin + k * period;
      sum += Math.max(0, Math.min(i + 1, centre + width / 2) - Math.max(i, centre - width / 2));
    }
    values[i] = sum;
  }
  return values;
};

/** Centres origin + (k + 0.5) * period within `reach` of [0, length), each rounded to 1 / steps of a pixel: the pixel it falls in and the step within it. */
export const markCentres = (origin: number, period: number, length: number, reach: number, steps: number): { pixel: number; step: number }[] => {
  const centres: { pixel: number; step: number }[] = [];
  for (let k = Math.floor((-reach - origin) / period - 0.5); origin + (k + 0.5) * period - reach < length; k += 1) {
    const centre = origin + (k + 0.5) * period;
    if (centre + reach <= 0) continue;
    const rounded = Math.round(centre * steps);
    const pixel = Math.floor(rounded / steps);
    centres.push({ pixel, step: rounded - pixel * steps });
  }
  return centres;
};

// White with the coverage as alpha.
const coverageBlock = (width: number, height: number, cover: (x: number, y: number) => number): OffscreenCanvas => {
  const image = new ImageData(width, height);
  image.data.fill(255);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) image.data[(y * width + x) * 4 + 3] = 255 * cover(x, y);
  }
  const block = offscreen(width, height);
  block.putImageData(image, 0, 0);
  return block.canvas;
};

// `tinted` gets the coverage of `mask` in the colour `flat`; it may be reused, as copy replaces all it held.
const tint = (tinted: OffscreenCanvasRenderingContext2D, mask: OffscreenCanvas, flat: string): OffscreenCanvas => {
  tinted.globalCompositeOperation = 'copy';
  tinted.drawImage(mask, 0, 0);
  tinted.globalCompositeOperation = 'source-in';
  tinted.fillStyle = flat;
  tinted.fillRect(0, 0, mask.width, mask.height);
  return tinted.canvas;
};

const byStep = (centres: { pixel: number; step: number }[]): Map<number, number[]> => {
  const groups = new Map<number, number[]>();
  for (const { pixel, step } of centres) {
    const group = groups.get(step);
    if (group) group.push(pixel);
    else groups.set(step, [pixel]);
  }
  return groups;
};

// Calls `run` once for each stretch of pixels with some coverage. A gap shorter than `bridged` pixels joins its neighbours: one more
// draw call costs more than that many transparent rows or columns.
const bridged = 16;
const coveredRuns = (coverage: Float64Array, run: (start: number, length: number) => void, bridge = bridged): void => {
  for (let start = 0; start < coverage.length; start += 1) {
    if ((coverage[start] ?? 0) <= 0) continue;
    let end = start + 1;
    for (let next = end; next < coverage.length && next - end < bridge; next += 1) {
      if ((coverage[next] ?? 0) > 0) end = next + 1;
    }
    run(start, end - start);
    start = end;
  }
};

type Flat = { colour: string; opaque: boolean };

// Blends in the marks of `draw` so that a fully covered pixel is exactly `flat`, the mark colour over the ground. A translucent `flat` would
// mix with the ground, so the coverage is first taken out with destination-out and added back with lighter: `draw` then runs twice.
const blend = (ctx: Context2D, flat: Flat, draw: (inColour: boolean) => void): void => {
  if (flat.opaque) {
    draw(true);
    return;
  }
  ctx.globalCompositeOperation = 'destination-out';
  draw(false);
  ctx.globalCompositeOperation = 'lighter';
  draw(true);
  ctx.globalCompositeOperation = 'source-over';
};

// Each draws its marks onto `ctx`, in target pixels, for marks `cell` pixels apart anchored where `at` puts the design origin.
// Every pixel depends only on its distance from that origin, so a slice of a panorama gets the bytes of the same place in the whole strip.
const marks: Record<string, (ctx: Context2D, flat: Flat, cell: number, at: Transform) => void> = {
  dots: (ctx, flat, cell, at) => {
    const { width, height } = ctx.canvas;
    const radius = cell * 0.18;
    const reach = Math.ceil(radius) + 1;
    const size = 2 * reach + 1;
    const columns = byStep(markCentres(at.x, cell, width, reach, dotSteps));
    const sprite = offscreen(size, size);
    sprite.fillStyle = '#FFFFFF';
    const row = offscreen(width + 2 * reach, size);
    const tinted = offscreen(width + 2 * reach, size);
    // Dots never overlap, so adding their coverage gives the coverage of the union.
    row.globalCompositeOperation = 'lighter';
    for (const [rowStep, ys] of byStep(markCentres(at.y, cell, height, reach, dotSteps))) {
      row.clearRect(0, 0, row.canvas.width, size);
      for (const [columnStep, xs] of columns) {
        sprite.clearRect(0, 0, size, size);
        sprite.beginPath();
        sprite.arc(reach + columnStep / dotSteps, reach + rowStep / dotSteps, radius, 0, Math.PI * 2);
        sprite.fill();
        for (const x of xs) row.drawImage(sprite.canvas, x, 0);
      }
      const colour = tint(tinted, row.canvas, flat.colour);
      // One row at a time: rows overlap at fine scales, and each blend must see the rows before it.
      for (const y of ys) blend(ctx, flat, (inColour) => { ctx.drawImage(inColour ? colour : row.canvas, -reach, y - reach); });
    }
  },
  // Bands at 45 degrees along x + y = c, so every pixel of one diagonal has the same coverage: row r of the block is the diagonals from r
  // on, and the block drawn from x = y onwards gives rows y to y + rows of the canvas.
  stripes: (ctx, flat, cell, at) => {
    const { width, height } = ctx.canvas;
    const rows = Math.min(blockSize, height);
    const length = width + height;
    const coverage = diagonalCoverage(length + rows, at.x + at.y, cell, cell * 0.35);
    const line = new Uint8ClampedArray(4 * (length + rows)).fill(255);
    for (let i = 0; i < length + rows; i += 1) line[4 * i + 3] = 255 * (coverage[i] ?? 0);
    const image = new ImageData(length, rows);
    for (let r = 0; r < rows; r += 1) image.data.set(line.subarray(4 * r, 4 * (r + length)), 4 * r * length);
    const block = offscreen(length, rows);
    block.putImageData(image, 0, 0);
    const mask = block.canvas;
    const colour = tint(offscreen(length, rows), mask, flat.colour);
    blend(ctx, flat, (inColour) => {
      for (let y = 0; y < height; y += rows) ctx.drawImage(inColour ? colour : mask, y, 0, width, rows, 0, y, width, rows);
    });
  },
  // One row of pixels stretched down the canvas for the vertical lines, one column stretched across for the horizontal lines, which go
  // over the vertical ones to give the coverage of their union.
  grid: (ctx, flat, cell, at) => {
    const { width, height } = ctx.canvas;
    const line = cell * 0.06;
    ctx.imageSmoothingEnabled = false;
    const lines = (coverage: Float64Array, mask: OffscreenCanvas, place: (image: OffscreenCanvas, start: number, length: number) => void, bridge?: number): void => {
      const colour = tint(offscreen(mask.width, mask.height), mask, flat.colour);
      blend(ctx, flat, (inColour) => { coveredRuns(coverage, (start, length) => { place(inColour ? colour : mask, start, length); }, bridge); });
    };
    const across = lineCoverage(width, at.x, cell, line);
    lines(across, coverageBlock(width, 1, (x) => across[x] ?? 0), (image, x, length) => { ctx.drawImage(image, x, 0, length, 1, x, 0, length, height); });
    const down = lineCoverage(height, at.y, cell, line);
    lines(down, coverageBlock(1, height, (_, y) => down[y] ?? 0), (image, y, length) => { ctx.drawImage(image, 0, y, 1, length, 0, y, width, length); });
    // A partly covered row mixes the flat colour with itself on a fully covered column, and processors round that differently. So those
    // columns go over each such row again, with no gap joined. `full` is true exactly when the block's clamped alpha byte is 255.
    const full = (cover: number): boolean => 255 * cover > 254.5;
    if (!across.some(full)) return;
    const fullColumns = coverageBlock(width, 1, (x) => (full(across[x] ?? 0) ? 1 : 0));
    const partRows = down.map((cover) => (cover > 0 && !full(cover) ? 1 : 0));
    lines(partRows, fullColumns, (image, y, length) => { ctx.drawImage(image, 0, 0, width, 1, 0, y, width, length); }, 1);
  },
};

/** The patterns the engine can draw, in the order the editor offers them. */
export const patternIds: readonly string[] = Object.keys(marks);

// The colour of a fully covered pixel: the mark colour over the ground at the pattern's opacity, as one fill gives it.
const flatColour = (background: PatternBackground): Flat => {
  const one = offscreen(1, 1);
  one.fillStyle = css(background.colours[0] ?? '#000000');
  one.fillRect(0, 0, 1, 1);
  one.globalAlpha = background.opacity;
  one.fillStyle = css(background.colours[1] ?? '#FFFFFF');
  one.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = one.getImageData(0, 0, 1, 1).data;
  return { colour: `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${String(a / 255)})`, opaque: a === 255 };
};

/** Fills the clear canvas of `ctx` with the ground and the pattern's marks, anchored where `transform` maps the design origin. Returns false for an unknown pattern; it and a scale that is not a positive number leave only the ground. */
export const drawPattern = (ctx: Context2D, background: PatternBackground, transform: Transform): boolean => {
  const { width, height } = ctx.canvas;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = css(background.colours[0] ?? '#000000');
  ctx.fillRect(0, 0, width, height);
  const draw = Object.hasOwn(marks, background.patternId) ? marks[background.patternId] : undefined;
  if (draw && Number.isFinite(background.scale) && background.scale > 0) {
    draw(ctx, flatColour(background), cellSize * clamp(background.scale, minScale, maxScale) * transform.scale, transform);
  }
  ctx.restore();
  return draw !== undefined;
};
