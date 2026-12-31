import type { BadgeLayer, Point } from '../../shared/model/types';
import { css, noShadow, tracePolygon, type Context2D } from './canvas';
import type { Rect } from './geometry';
import { layoutText } from './layout';
import { burstOutline, starOutline } from './shapes';
import { fontStack, type TextSource } from './text';

// Badges carry no font of their own; they use the bundled sans-serif.
export const badgeFont = 'inter';
export const badgeWeights = { value: 700, label: 500 };

// Cap height of the bundled sans-serif as a fraction of its size.
export const capHeight = 0.727;
const starShape = (box: Rect): Point[] => starOutline(box, 5, 0.5);

/** `faint` is the foreground for unfilled parts, `faintSolid` for secondary marks. */
type Paint = { ctx: Context2D; fg: string; bg: string; faint: string; faintSolid: string; outline: boolean; line: number };
type Texts = { value: TextSource | null; label: TextSource | null };
/** Lays out one badge type in `box`; `u` is the badge's unit length, about its height for a two-to-one box. */
type Layout = (paint: Paint, box: Rect, u: number, texts: Texts) => void;
type Entry = { source: TextSource | null; weight: number; size: number };

const font = (weight: number, size: number): string => `${String(weight)} ${String(size)}px ${fontStack(badgeFont)}`;

const textOf = (source: TextSource | null): string => source?.runs.map((run) => run.text).join('') ?? '';

// The size at which the text fits `width`, never above `size`.
const fitted = (ctx: Context2D, text: string, weight: number, size: number, width: number): number => {
  ctx.font = font(weight, size);
  const measured = ctx.measureText(text).width;
  return measured > width ? Math.max(0, (size * width) / measured) : size;
};

const fillLine = (paint: Paint, source: TextSource | null, weight: number, size: number, at: Point, align: CanvasTextAlign): void => {
  const { ctx } = paint;
  ctx.font = font(weight, size);
  ctx.direction = source?.direction ?? 'ltr';
  ctx.textAlign = align;
  ctx.fillStyle = paint.fg;
  ctx.fillText(textOf(source), at.x, at.y);
};

// Stacks lines from top to bottom, centred on `cy` by their cap heights, each shrunk to the width.
const column = (paint: Paint, entries: readonly Entry[], x: number, cy: number, width: number, align: CanvasTextAlign = 'left'): void => {
  const lines = entries
    .map((entry) => ({ ...entry, size: fitted(paint.ctx, textOf(entry.source), entry.weight, entry.size, width) }))
    .filter((line) => textOf(line.source) !== '');
  const gaps = lines.slice(1).map((line) => line.size * 0.62);
  const total = lines.reduce((sum, line) => sum + line.size * capHeight, 0) + gaps.reduce((sum, gap) => sum + gap, 0);
  let baseline = cy - total / 2;
  lines.forEach((line, index) => {
    baseline += line.size * capHeight + (gaps[index - 1] ?? 0);
    fillLine(paint, line.source, line.weight, line.size, { x: align === 'center' ? x + width / 2 : x, y: baseline }, align);
  });
};

// The badge ground: filled with the background colour, or a foreground line inside the box. Only the ground casts the layer shadow.
const ground = (paint: Paint, trace: (inset: number) => void): void => {
  const { ctx } = paint;
  ctx.beginPath();
  trace(paint.outline ? paint.line / 2 : 0);
  ctx.lineJoin = 'round';
  if (paint.outline) {
    ctx.lineWidth = paint.line;
    ctx.strokeStyle = paint.fg;
    ctx.stroke();
  } else {
    ctx.fillStyle = paint.bg;
    ctx.fill();
  }
  ctx.shadowColor = noShadow;
};

const card = (paint: Paint, box: Rect, radius: number): void => {
  ground(paint, (inset) => {
    paint.ctx.roundRect(box.x + inset, box.y + inset, box.width - inset * 2, box.height - inset * 2, Math.max(0, radius - inset));
  });
};

// A solid mark with its glyph cut in the ground colour, or in outline a drawn mark with a solid glyph.
const emblem = (paint: Paint, trace: () => void, glyph: (colour: string) => void): void => {
  const { ctx } = paint;
  ctx.beginPath();
  trace();
  ctx.lineJoin = 'round';
  if (paint.outline) {
    ctx.lineWidth = paint.line;
    ctx.strokeStyle = paint.fg;
    ctx.stroke();
    glyph(paint.fg);
  } else {
    ctx.fillStyle = paint.fg;
    ctx.fill();
    glyph(paint.bg);
  }
};

const strokePath = (ctx: Context2D, colour: string, width: number, points: readonly Point[]): void => {
  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = width;
  ctx.strokeStyle = colour;
  ctx.stroke();
};

// A value such as "4.8", "4,8" or one in Arabic-Indic digits, out of five; a value that is not a number fills every star.
const ratingOf = (source: TextSource | null): number => {
  const digits = textOf(source)
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[,\u066B]/, '.');
  const value = Number.parseFloat(digits);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value / 5)) : 1;
};

// Stars filled up to `share` of the row. A star not filled whole shows faintly with a thin outline, so it still reads as a star; a hard gradient stop does the filled part, as a clip would rasterise differently on page and offscreen canvases.
const starRow = (paint: Paint, left: number, top: number, size: number, gap: number, share: number): void => {
  const { ctx } = paint;
  for (let index = 0; index < 5; index += 1) {
    const x = left + index * (size + gap);
    const filled = Math.min(1, Math.max(0, share * 5 - index));
    ctx.beginPath();
    tracePolygon(ctx, starShape({ x, y: top, width: size, height: size * 0.95 }), size * 0.06);
    if (filled < 1) {
      ctx.fillStyle = paint.faint;
      ctx.fill();
    }
    if (filled > 0) {
      const gradient = ctx.createLinearGradient(x, 0, x + size, 0);
      gradient.addColorStop(0, paint.fg);
      gradient.addColorStop(filled, paint.fg);
      gradient.addColorStop(filled, 'transparent');
      gradient.addColorStop(1, 'transparent');
      ctx.fillStyle = gradient;
      ctx.fill();
    }
    if (filled < 1) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = size * 0.07;
      ctx.strokeStyle = paint.fg;
      ctx.stroke();
    }
  }
};

const rating: Layout = (paint, box, u, { value, label }) => {
  const { ctx } = paint;
  card(paint, box, u * 0.24);
  const pad = u * 0.22;
  const cy = box.y + box.height / 2;
  const size = fitted(ctx, textOf(value), badgeWeights.value, u * 0.56, box.width * 0.36);
  ctx.font = font(badgeWeights.value, size);
  const valueWidth = ctx.measureText(textOf(value)).width;
  fillLine(paint, value, badgeWeights.value, size, { x: box.x + pad, y: cy + (size * capHeight) / 2 }, 'left');
  const left = box.x + pad + valueWidth + u * 0.2;
  const width = box.x + box.width - pad - left;
  const star = Math.min(u * 0.2, width / 5.6);
  const labelSize = fitted(ctx, textOf(label), badgeWeights.label, u * 0.16, width);
  const gap = labelSize > 0 && textOf(label) !== '' ? u * 0.12 : 0;
  const total = star + gap + (gap > 0 ? labelSize * capHeight : 0);
  starRow(paint, left, cy - total / 2, star, star * 0.15, ratingOf(value));
  if (gap > 0) fillLine(paint, label, badgeWeights.label, labelSize, { x: left, y: cy + total / 2 }, 'left');
};

const rank: Layout = (paint, box, u, { value, label }) => {
  const { ctx } = paint;
  card(paint, box, u * 0.24);
  const pad = u * 0.17;
  const d = u * 0.66;
  const cx = box.x + pad + d / 2;
  const cy = box.y + box.height / 2;
  emblem(
    paint,
    () => {
      // The line can be wider than a tiny disc, and arc throws on a negative radius.
      ctx.arc(cx, cy, Math.max(0, d / 2 - (paint.outline ? paint.line / 2 : 0)), 0, Math.PI * 2);
    },
    (colour) => {
      const size = fitted(ctx, textOf(value), badgeWeights.value, u * 0.3, d * 0.7);
      fillLine({ ...paint, fg: colour }, value, badgeWeights.value, size, { x: cx, y: cy + (size * capHeight) / 2 }, 'center');
    },
  );
  const left = box.x + pad + d + u * 0.2;
  column(paint, [{ source: label, weight: badgeWeights.value, size: u * 0.2 }], left, cy, box.x + box.width - pad - left);
};

const award: Layout = (paint, box, u, { value, label }) => {
  const { ctx } = paint;
  card(paint, box, u * 0.24);
  const pad = u * 0.17;
  const d = u * 0.6;
  const cx = box.x + pad + u * 0.05 + d / 2;
  const cy = box.y + box.height / 2 - u * 0.07;
  // Two ribbon tails behind the rosette, each ending in a notch; in outline they start at its rim, as nothing covers them inside it.
  const start = cy + d * (paint.outline ? 0.47 : 0.2);
  const tail = (side: -1 | 1): Point[] => {
    const inner = cx + side * d * 0.06;
    const outer = cx + side * d * 0.36;
    const low = cy + d * 0.78;
    return [
      { x: inner, y: start },
      { x: outer, y: start },
      { x: outer + side * d * 0.06, y: low },
      { x: (inner + outer) / 2 + side * d * 0.04, y: low - d * 0.13 },
      { x: inner - side * d * 0.02, y: low - d * 0.02 },
    ];
  };
  ctx.fillStyle = paint.fg;
  for (const side of [-1, 1] as const) {
    ctx.beginPath();
    tracePolygon(ctx, tail(side), u * 0.012);
    ctx.fill();
  }
  const rosette = { x: cx - d / 2, y: cy - d / 2, width: d, height: d };
  if (!paint.outline) {
    // A gap in the ground colour parts the solid rosette from the tails of the same colour.
    ctx.beginPath();
    tracePolygon(ctx, burstOutline(rosette, 18, 0.1), d * 0.03);
    ctx.lineJoin = 'round';
    ctx.lineWidth = d * 0.07;
    ctx.strokeStyle = paint.bg;
    ctx.stroke();
  }
  emblem(
    paint,
    () => {
      tracePolygon(ctx, burstOutline(rosette, 18, 0.1), d * 0.03);
    },
    (colour) => {
      const ring = d * 0.33;
      if (!paint.outline) {
        ctx.beginPath();
        ctx.arc(cx, cy, ring, 0, Math.PI * 2);
        ctx.lineWidth = d * 0.035;
        ctx.strokeStyle = colour;
        ctx.stroke();
      }
      const star = d * 0.34;
      ctx.beginPath();
      tracePolygon(ctx, starShape({ x: cx - star / 2, y: cy - star / 2, width: star, height: star * 0.95 }), star * 0.05);
      ctx.fillStyle = colour;
      ctx.fill();
    },
  );
  const left = box.x + pad + d + u * 0.3;
  column(
    paint,
    [
      { source: value, weight: badgeWeights.value, size: u * 0.32 },
      { source: label, weight: badgeWeights.label, size: u * 0.15 },
    ],
    left,
    box.y + box.height / 2,
    box.x + box.width - pad - left,
  );
};

const downloads: Layout = (paint, box, u, { value, label }) => {
  const { ctx } = paint;
  card(paint, box, u * 0.24);
  const pad = u * 0.19;
  const d = u * 0.62;
  const x = box.x + pad;
  const cy = box.y + box.height / 2;
  const inset = paint.outline ? paint.line / 2 : 0;
  emblem(
    paint,
    () => {
      ctx.roundRect(x + inset, cy - d / 2 + inset, d - inset * 2, d - inset * 2, d * 0.3);
    },
    (colour) => {
      const cx = x + d / 2;
      const weight = d * 0.085;
      strokePath(ctx, colour, weight, [{ x: cx, y: cy - d * 0.24 }, { x: cx, y: cy + d * 0.08 }]);
      strokePath(ctx, colour, weight, [{ x: cx - d * 0.15, y: cy - d * 0.06 }, { x: cx, y: cy + d * 0.09 }, { x: cx + d * 0.15, y: cy - d * 0.06 }]);
      strokePath(ctx, colour, weight, [{ x: cx - d * 0.22, y: cy + d * 0.12 }, { x: cx - d * 0.22, y: cy + d * 0.22 }, { x: cx + d * 0.22, y: cy + d * 0.22 }, { x: cx + d * 0.22, y: cy + d * 0.12 }]);
    },
  );
  const left = x + d + u * 0.22;
  column(
    paint,
    [
      { source: value, weight: badgeWeights.value, size: u * 0.36 },
      { source: label, weight: badgeWeights.label, size: u * 0.15 },
    ],
    left,
    cy,
    box.x + box.width - pad - left,
  );
};

const review: Layout = (paint, box, u, { value, label }) => {
  const { ctx } = paint;
  card(paint, box, u * 0.2);
  const pad = u * 0.2;
  // An opening quote mark: two round heads with tails that curl up and to the right.
  const mark = u * 0.06;
  ctx.fillStyle = paint.faintSolid;
  for (const shift of [0, mark * 2.7]) {
    const cx = box.x + pad + mark + shift;
    const cy = box.y + pad + mark * 3;
    ctx.beginPath();
    ctx.arc(cx, cy, mark, 0, Math.PI * 2);
    ctx.moveTo(cx - mark, cy);
    ctx.quadraticCurveTo(cx - mark * 1.1, cy - mark * 2.3, cx + mark * 0.9, cy - mark * 2.9);
    ctx.quadraticCurveTo(cx - mark * 0.1, cy - mark * 2, cx + mark * 0.3, cy - mark * 0.95);
    ctx.closePath();
    ctx.fill();
  }
  const footer = u * 0.2;
  const left = box.x + pad + mark * 6.2;
  const area = { x: left, y: box.y + pad, width: box.x + box.width - pad - left, height: box.height - pad * 2 - footer - u * 0.06 };
  if (value && area.width > 0 && area.height > 0) {
    ctx.direction = value.direction;
    ctx.textAlign = 'left';
    ctx.fillStyle = paint.fg;
    const layout = layoutText({
      runs: value.runs,
      width: area.width,
      height: area.height,
      fontSize: u * 0.17,
      lineHeight: 1.22,
      letterSpacing: 0,
      maxLines: 4,
      autoFit: true,
      direction: value.direction,
      align: 'start',
      uppercase: false,
      measure: (text, _style, size) => {
        ctx.font = font(badgeWeights.label, size);
        return ctx.measureText(text).width;
      },
    });
    ctx.font = font(badgeWeights.label, layout.fontSize);
    for (const segment of layout.lines.flat()) ctx.fillText(segment.text, area.x + segment.x, area.y + segment.y);
  }
  const star = u * 0.11;
  const baseline = box.y + box.height - pad;
  starRow(paint, left, baseline - star * 0.95, star, star * 0.14, 1);
  const labelLeft = left + star * 5.56 + u * 0.12;
  const size = fitted(ctx, textOf(label), badgeWeights.value, u * 0.12, box.x + box.width - pad - labelLeft);
  fillLine(paint, label, badgeWeights.value, size, { x: labelLeft, y: baseline }, 'left');
};

const editorsChoice: Layout = (paint, box, u, { value, label }) => {
  const { ctx } = paint;
  card(paint, box, u * 0.24);
  const pad = u * 0.2;
  const w = u * 0.44;
  const h = u * 0.62;
  const x = box.x + pad + u * 0.04;
  const cy = box.y + box.height / 2;
  const top = cy - h / 2;
  // A bookmark ribbon with a notched end and a tick.
  emblem(
    paint,
    () => {
      tracePolygon(
        ctx,
        [
          { x, y: top },
          { x: x + w, y: top },
          { x: x + w, y: top + h },
          { x: x + w / 2, y: top + h - w * 0.36 },
          { x, y: top + h },
        ],
        w * 0.1,
      );
    },
    (colour) => {
      strokePath(ctx, colour, w * 0.12, [
        { x: x + w * 0.27, y: top + h * 0.36 },
        { x: x + w * 0.45, y: top + h * 0.5 },
        { x: x + w * 0.75, y: top + h * 0.22 },
      ]);
    },
  );
  const left = x + w + u * 0.24;
  column(
    paint,
    [
      { source: value, weight: badgeWeights.value, size: u * 0.24 },
      { source: label, weight: badgeWeights.label, size: u * 0.15 },
    ],
    left,
    cy,
    box.x + box.width - pad - left,
  );
};

const fresh: Layout = (paint, box, u, { value, label }) => {
  const { ctx } = paint;
  card(paint, box, Math.min(box.width, box.height) / 2);
  const h = Math.min(box.height, u * 1.1);
  const spark = h * 0.36;
  const gap = h * 0.13;
  const valueSize = h * 0.36;
  const labelSize = h * 0.3;
  ctx.font = font(badgeWeights.value, valueSize);
  const valueWidth = ctx.measureText(textOf(value)).width;
  ctx.font = font(badgeWeights.label, labelSize);
  const labelWidth = textOf(label) === '' ? 0 : ctx.measureText(textOf(label)).width + gap * 1.4;
  const natural = spark + gap + valueWidth + labelWidth;
  const room = box.width - box.height * 0.7;
  const scale = natural > room ? Math.max(0, room / natural) : 1;
  let x = box.x + (box.width - natural * scale) / 2;
  const cy = box.y + box.height / 2;
  const sparkSize = spark * scale;
  ctx.beginPath();
  tracePolygon(ctx, starOutline({ x, y: cy - sparkSize / 2, width: sparkSize, height: sparkSize }, 4, 0.34), sparkSize * 0.04);
  ctx.fillStyle = paint.fg;
  ctx.fill();
  x += (spark + gap) * scale;
  const baseline = cy + (valueSize * scale * capHeight) / 2;
  fillLine(paint, value, badgeWeights.value, valueSize * scale, { x, y: baseline }, 'left');
  if (labelWidth > 0) fillLine({ ...paint, fg: paint.faintSolid }, label, badgeWeights.label, labelSize * scale, { x: x + (valueWidth + gap * 1.4) * scale, y: baseline }, 'left');
};

const price: Layout = (paint, box, u, { value, label }) => {
  const { ctx } = paint;
  const point = Math.min(box.height * 0.42, box.width * 0.3);
  const cy = box.y + box.height / 2;
  const hole = { x: box.x + point * 0.86, r: Math.min(box.height, u) * 0.075 };
  // A tag pointing left with a punched hole; the hole runs the other way so it stays open.
  ground(paint, (inset) => {
    const left = box.x + inset * 1.6;
    const right = box.x + box.width - inset;
    const top = box.y + inset;
    const bottom = box.y + box.height - inset;
    tracePolygon(ctx, [{ x: left, y: cy }, { x: box.x + point, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: box.x + point, y: bottom }], u * 0.14);
    ctx.moveTo(hole.x + hole.r, cy);
    ctx.arc(hole.x, cy, hole.r, 0, Math.PI * 2, true);
  });
  const left = box.x + point + u * 0.16;
  column(
    paint,
    [
      { source: value, weight: badgeWeights.value, size: u * 0.42 },
      { source: label, weight: badgeWeights.label, size: u * 0.15 },
    ],
    left,
    cy,
    box.x + box.width - u * 0.22 - left,
  );
};

const layouts = new Map<string, Layout>([
  ['rating', rating],
  ['rank', rank],
  ['award', award],
  ['downloads', downloads],
  ['review', review],
  ['editors-choice', editorsChoice],
  ['new', fresh],
  ['price', price],
]);

/** True when the badge's type has a layout and its variant is filled or outline. */
export const isKnownBadge = (layer: BadgeLayer): boolean => layouts.has(layer.badgeType) && (layer.variant === 'filled' || layer.variant === 'outline');

/** Draws a badge of a known type, or the rank layout for any other type; `outline` is the outline variant, every other variant is filled. */
export const drawBadge = (ctx: Context2D, layer: BadgeLayer, texts: Texts): void => {
  const box = { x: layer.x, y: layer.y, width: layer.w, height: layer.h };
  const u = Math.min(layer.h, layer.w / 2.2);
  if (u <= 0) return;
  ctx.textBaseline = 'alphabetic';
  ctx.letterSpacing = '0px';
  const paint = {
    ctx,
    fg: css(layer.colours.foreground),
    bg: css(layer.colours.background),
    faint: css(layer.colours.foreground, 0.3),
    faintSolid: css(layer.colours.foreground, 0.72),
    outline: layer.variant === 'outline',
    line: Math.max(1, u * 0.035),
  };
  (layouts.get(layer.badgeType) ?? rank)(paint, box, u, texts);
};
