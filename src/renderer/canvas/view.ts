import type { Rect } from '../engine/geometry';
import type { Size } from '../engine/mapping';

/** Screen position (CSS px, relative to the viewport) = (x, y) + zoom × world position. */
export type View = { zoom: number; x: number; y: number };
type Point = { x: number; y: number };

export const minZoom = 0.25;
export const maxZoom = 2;
const steps = [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 1.75, 2];

// World units: at 100% the longer side of a slide is this many CSS px, whatever its design size.
const slideLength = 640;
const slideGap = 48;

export const clampZoom = (zoom: number): number => (Number.isFinite(zoom) ? Math.min(maxZoom, Math.max(minZoom, zoom)) : 1);

export const zoomAbout = (view: View, zoom: number, point: Point): View => {
  const next = clampZoom(zoom);
  if (next === view.zoom) return view;
  const ratio = next / view.zoom;
  return { zoom: next, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio };
};

export const stepZoom = (view: View, direction: 1 | -1, point: Point): View => {
  const epsilon = 1e-6;
  const next = direction > 0 ? steps.find((step) => step > view.zoom + epsilon) : steps.findLast((step) => step < view.zoom - epsilon);
  return zoomAbout(view, next ?? view.zoom, point);
};

export const fitView = (box: Rect, viewport: Size, padding: number): View => {
  const zoom = clampZoom(Math.min((viewport.width - 2 * padding) / box.width, (viewport.height - 2 * padding) / box.height));
  return { zoom, x: viewport.width / 2 - zoom * (box.x + box.width / 2), y: viewport.height / 2 - zoom * (box.y + box.height / 2) };
};

/** World box of the slide at `index` in the strip; slides of a size group share one design size. */
export const slideBox = (design: Size, index: number): Rect => {
  const scale = slideLength / Math.max(design.width, design.height);
  const width = design.width * scale;
  return { x: index * (width + slideGap), y: 0, width, height: design.height * scale };
};

export type RulerTicks = { step: number; major: { value: number; at: number }[]; minor: { at: number }[] };

const minLabelGap = 56;

/** Ticks for a ruler whose design unit 0 sits at `origin` CSS px, covering `from` to `to` CSS px; steps are 1, 2 or 5 × 10ⁿ units. */
export const rulerTicks = (origin: number, pxPerUnit: number, from: number, to: number): RulerTicks => {
  const magnitude = 10 ** Math.floor(Math.log10(minLabelGap / pxPerUnit));
  const step = [1, 2, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate * pxPerUnit >= minLabelGap) ?? 10 * magnitude;
  const major: RulerTicks['major'] = [];
  const minor: RulerTicks['minor'] = [];
  const last = (to - origin) / pxPerUnit;
  for (let value = Math.floor((from - origin) / pxPerUnit / step) * step; value <= last; value += step) {
    major.push({ value, at: origin + value * pxPerUnit });
    for (let i = 1; i < 5; i += 1) {
      const at = origin + (value + (i * step) / 5) * pxPerUnit;
      if (at >= from && at <= to) minor.push({ at });
    }
  }
  return { step, major, minor };
};

/** Indexes of the slides that cross the viewport horizontally, plus one neighbour on each side, in strip order. */
export const slidesInView = (view: View, viewportWidth: number, design: Size, count: number): number[] => {
  const visible: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const box = slideBox(design, index);
    const left = view.x + view.zoom * box.x;
    if (left < viewportWidth && left + view.zoom * box.width > 0) visible.push(index);
  }
  const first = visible[0];
  const last = visible.at(-1);
  if (first === undefined || last === undefined) return [];
  const from = Math.max(0, first - 1);
  return Array.from({ length: Math.min(count - 1, last + 1) - from + 1 }, (_, i) => from + i);
};

/** Device pixels of one slide picture at this zoom; the height follows the design aspect so the picture is never stretched. */
export const pixelSize = (design: Size, zoom: number, dpr: number): Size => {
  const width = Math.max(1, Math.round(slideBox(design, 0).width * zoom * dpr));
  return { width, height: Math.max(1, Math.round((width * design.height) / design.width)) };
};
