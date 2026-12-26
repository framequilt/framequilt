import type { PatternBackground } from '../../shared/model/types';
import { clamp, css, type Context2D } from './canvas';
import type { Rect } from './geometry';

// Design units between marks at scale 1.
const cellSize = 48;
// The project schema's scale range; bad content outside it must not flood the path with marks.
const minScale = 0.1;
const maxScale = 10;

const marks: Record<string, (ctx: Context2D, area: Rect, cell: number) => void> = {
  dots: (ctx, area, cell) => {
    const radius = cell * 0.18;
    for (let y = Math.floor(area.y / cell) * cell; y < area.y + area.height; y += cell) {
      for (let x = Math.floor(area.x / cell) * cell; x < area.x + area.width; x += cell) {
        ctx.moveTo(x + cell / 2 + radius, y + cell / 2);
        ctx.arc(x + cell / 2, y + cell / 2, radius, 0, Math.PI * 2);
      }
    }
  },
  // Bands at 45 degrees, each along the line x + y = c.
  stripes: (ctx, area, cell) => {
    const band = cell * 0.35;
    const top = area.y;
    const bottom = area.y + area.height;
    for (let c = Math.floor((area.x + top) / cell) * cell; c < area.x + area.width + bottom; c += cell) {
      ctx.moveTo(c - top, top);
      ctx.lineTo(c + band - top, top);
      ctx.lineTo(c + band - bottom, bottom);
      ctx.lineTo(c - bottom, bottom);
      ctx.closePath();
    }
  },
  grid: (ctx, area, cell) => {
    const line = cell * 0.06;
    for (let x = Math.floor(area.x / cell) * cell; x < area.x + area.width + line; x += cell) ctx.rect(x - line / 2, area.y, line, area.height);
    for (let y = Math.floor(area.y / cell) * cell; y < area.y + area.height + line; y += cell) ctx.rect(area.x, y - line / 2, area.width, line);
  },
};

/** The patterns the engine can draw, in the order the editor offers them. */
export const patternIds: readonly string[] = Object.keys(marks);

/**
 * Fills `area` (design units, under the background transform) with the ground colour and the pattern's marks.
 * Marks are anchored to the design origin. Returns false for an unknown pattern, which leaves only the ground.
 */
export const drawPattern = (ctx: Context2D, background: PatternBackground, area: Rect): boolean => {
  ctx.fillStyle = css(background.colours[0] ?? '#000000');
  ctx.fillRect(area.x, area.y, area.width, area.height);
  const draw = Object.hasOwn(marks, background.patternId) ? marks[background.patternId] : undefined;
  if (!draw) return false;
  ctx.save();
  ctx.globalAlpha *= background.opacity;
  ctx.fillStyle = css(background.colours[1] ?? '#FFFFFF');
  // One path filled once, so crossing marks do not stack their opacity.
  ctx.beginPath();
  draw(ctx, area, cellSize * clamp(background.scale, minScale, maxScale));
  ctx.fill();
  ctx.restore();
  return true;
};
