import type { Device } from '../../shared/devices/devices';
import type { StatusBar } from '../../shared/model/types';
import { rangeValue } from '../../shared/ranges';
import { badgeFont, capHeight } from './badge';
import { clamp, type Context2D } from './canvas';
import type { Rect } from './geometry';
import { fontStack } from './text';

export const statusFont = { fontId: badgeFont, weight: 600 };

// Every length below is a share of the time's font size.
const bar = { width: 0.17, gap: 0.11, heights: [0.28, 0.42, 0.56, 0.7], radius: 0.05 };
const signalWidth = bar.heights.length * bar.width + (bar.heights.length - 1) * bar.gap;
const fan = { reach: 0.7, bands: [[0, 0.21], [0.31, 0.45], [0.55, 0.7]], half: Math.PI / 4 } as const;
const fanWidth = 2 * fan.reach * Math.sin(fan.half);
const battery = { width: 1.42, height: 0.7, radius: 0.22, line: 0.065, pad: 0.055, tipGap: 0.05, tip: 0.075, tipHeight: 0.26, faint: 0.45 };
const markGap = 0.3;
/** The three marks from the first signal bar to the battery's tip, as a share of the font size. */
export const marksWidth = signalWidth + markGap + fanWidth + markGap + battery.width + battery.tipGap + battery.tip;
const markHeight = 0.7;

// The time needs about this much room; a longer one shrinks.
const timeWidth = 2.2;
// Smaller than this beside its usual size, a bar no longer looks like one.
const minShrink = 0.65;

type Span = { from: number; to: number };
/** Lengths in the device's units from the body's top left: the font size, the line through the middle of the bar, where the marks start and the room of the time.
 * The time stands about `centre` beside a wide cut-out, and at the start of its room without one. */
export type StatusBarPlace = { size: number; y: number; marksX: number; time: Span & { centre?: number } };

/** Where a device shows a status bar; undefined for a kind that has none, or when a cut-out leaves no room for it. */
export const statusBarPlace = ({ kind, screen, parts }: Device): StatusBarPlace | undefined => {
  if (kind === 'watch' || kind === 'laptop') return undefined;
  // A tablet's bar is small beside its screen; an open foldable is as high as when it is folded, so its height keeps both bars alike.
  const usual = kind === 'tablet' ? Math.min(screen.w, screen.h) * 0.0145 : Math.min(screen.w * 0.041, screen.h * 0.0235);
  const cutouts = parts.flatMap((part) => (part.kind === 'island' || part.kind === 'notch' || part.kind === 'punch-hole' ? [part] : []));
  const lowest = screen.y + usual * 4;
  const beside = cutouts.find((part) => part.y + part.h / 2 <= lowest);
  const y = clamp(beside ? beside.y + beside.h / 2 : screen.y + screen.cornerRadius / 2, screen.y + usual * 1.2, lowest);

  const inWay = cutouts.filter((part) => part.y < y + usual / 2 && part.y + part.h > y - usual / 2);
  const middle = screen.x + screen.w / 2;
  const cut = inWay.length > 0 ? { from: Math.min(...inWay.map((part) => part.x)), to: Math.max(...inWay.map((part) => part.x + part.w)) } : { from: middle, to: middle };
  // How far the round corner reaches in at the top of the marks.
  const rise = Math.max(0, screen.cornerRadius - (y - (usual * markHeight) / 2 - screen.y));
  const corner = screen.cornerRadius - Math.sqrt(Math.max(0, screen.cornerRadius ** 2 - rise ** 2));
  const edge = corner + usual * 0.9;
  const right = screen.x + screen.w;
  const time: Span = { from: screen.x + edge, to: cut.from - usual * 0.5 };
  const marks: Span = { from: cut.to + usual * 0.5, to: right - edge };
  const shrink = Math.min(1, (time.to - time.from) / (usual * timeWidth), (marks.to - marks.from) / (usual * marksWidth));
  if (!(shrink >= minShrink)) return undefined;

  const size = usual * shrink;
  const width = size * marksWidth;
  const wide = cut.to - cut.from > screen.w * 0.15;
  const marksX = wide ? clamp((cut.to + right - width) / 2, marks.from, marks.to - width) : marks.to - width;
  return { size, y, marksX, time: { ...time, ...(wide && { centre: (screen.x + cut.from) / 2 }) } };
};

const timeStart = ({ from, to, centre }: StatusBarPlace['time'], width: number): number => (centre === undefined ? from : clamp(centre - width / 2, from, to - width));

/** What a time of the usual length and the three marks cover, in the device's units. */
export const coveredAreas = ({ size, y, marksX, time }: StatusBarPlace): Rect[] => {
  const height = size * markHeight;
  const top = y - height / 2;
  return [{ x: timeStart(time, size * timeWidth), y: top, width: size * timeWidth, height }, { x: marksX, y: top, width: size * marksWidth, height }];
};

const drawSignal = (ctx: Context2D, x: number, bottom: number, size: number): void => {
  ctx.beginPath();
  bar.heights.forEach((height, i) => {
    ctx.roundRect(x + i * (bar.width + bar.gap) * size, bottom - height * size, bar.width * size, height * size, bar.radius * size);
  });
  ctx.fill();
};

const drawFan = (ctx: Context2D, x: number, bottom: number, size: number): void => {
  const centre = x + (fanWidth / 2) * size;
  const [start, end] = [-Math.PI / 2 - fan.half, -Math.PI / 2 + fan.half];
  for (const [inner, outer] of fan.bands) {
    ctx.beginPath();
    ctx.arc(centre, bottom, outer * size, start, end);
    ctx.arc(centre, bottom, inner * size, end, start, true);
    ctx.closePath();
    ctx.fill();
  }
};

const drawBattery = (ctx: Context2D, x: number, top: number, size: number, level: number): void => {
  const { width, height, radius, line, pad, tipGap, tip, tipHeight, faint } = battery;
  ctx.save();
  ctx.globalAlpha = faint;
  ctx.lineWidth = line * size;
  ctx.beginPath();
  ctx.roundRect(x + (line / 2) * size, top + (line / 2) * size, (width - line) * size, (height - line) * size, (radius - line / 2) * size);
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(x + (width + tipGap) * size, top + ((height - tipHeight) / 2) * size, tip * size, tipHeight * size, [0, tip * size, tip * size, 0]);
  ctx.fill();
  ctx.restore();
  if (level === 0) return;
  const inset = line + pad;
  const charge = (width - inset * 2) * level * size;
  ctx.beginPath();
  ctx.roundRect(x + inset * size, top + inset * size, charge, (height - inset * 2) * size, Math.min((radius - inset) * size, charge / 2));
  ctx.fill();
};

/** Draws the bar over the top of the screen; the transform of `ctx` must map the device's units. */
export const drawStatusBar = (ctx: Context2D, device: Device, { time, battery: level, tone }: StatusBar): void => {
  const place = statusBarPlace(device);
  if (!place) return;
  const { size, y, marksX } = place;
  const text = time.trim();
  ctx.fillStyle = tone === 'light' ? '#FFFFFF' : '#000000';
  ctx.strokeStyle = ctx.fillStyle;
  const setFont = (fontSize: number): void => {
    ctx.font = `${String(statusFont.weight)} ${String(fontSize)}px ${fontStack(statusFont.fontId)}`;
  };
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  setFont(size);
  const room = place.time.to - place.time.from;
  const usual = ctx.measureText(text).width;
  const fontSize = usual > room ? (size * room) / usual : size;
  const width = Math.min(usual, room);
  setFont(fontSize);
  ctx.fillText(text, timeStart(place.time, width), y + (capHeight * fontSize) / 2);

  const top = y - (markHeight / 2) * size;
  const bottom = y + (markHeight / 2) * size;
  const fanX = marksX + (signalWidth + markGap) * size;
  drawSignal(ctx, marksX, bottom, size);
  drawFan(ctx, fanX, bottom, size);
  drawBattery(ctx, fanX + (fanWidth + markGap) * size, top, size, rangeValue(level, 'batteryLevel') / 100);
};
