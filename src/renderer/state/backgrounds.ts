import { formatHex, parseColour, relativeLuminance, type Rgba } from '../../shared/colour';
import type { AssetHash, Colour, GradientStop, Id, MeshGlow, PanoramaFill } from '../../shared/model/types';
import { ranges } from '../../shared/ranges';

export type BackgroundStyle = 'solid' | 'gradient' | 'mesh' | 'image' | 'pattern';

export const backgroundStyles: readonly BackgroundStyle[] = ['solid', 'gradient', 'mesh', 'image', 'pattern'];

const white = '#FFFFFF';
// How far a style's second colour moves from the first toward white or black.
const partnerMix = 0.45;
const glowOpacity = 0.85;
// Relative luminance under which a colour counts as dark and gets a lighter partner.
const darkBelow = 0.4;
const patternOpacity = 0.35;
// Where new glows go, as fractions of the slide, in order; the first is where a switch to mesh puts its one glow.
const glowSpots = [
  { x: 0.25, y: 0.2 },
  { x: 0.8, y: 0.35 },
  { x: 0.3, y: 0.8 },
  { x: 0.75, y: 0.85 },
  { x: 0.5, y: 0.5 },
  { x: 0.15, y: 0.55 },
] as const;
const glowColours = ['#FFB86B', '#7FD1C7', '#A78BFA', '#F472B6', '#93C5FD'];
// Past the fixed spots, new glows go down the middle from this height, this far apart.
const extraGlowTop = 0.1;
const extraGlowGap = 0.17;
const barMiddle = 0.5;

const rgba = (colour: Colour): Rgba => {
  const parsed = parseColour(colour);
  return parsed.ok ? parsed.value : { r: 0, g: 0, b: 0, a: 1 };
};

const mix = (from: Colour, to: Colour, t: number): Colour => {
  const a = rgba(from);
  const b = rgba(to);
  return formatHex({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t, a: a.a + (b.a - a.a) * t });
};

// A second colour that reads against the first: lighter for a dark colour, darker for a light one.
const partner = (colour: Colour): Colour => mix(colour, relativeLuminance(rgba(colour)) < darkBelow ? white : '#000000', partnerMix);

/** The colour a style switch carries over: the solid colour, the first stop, the mesh base or the pattern ground. */
export const firstColour = (fill: PanoramaFill): Colour => {
  switch (fill.type) {
    case 'solid':
      return fill.colour;
    case 'gradient':
      return fill.stops[0]?.colour ?? white;
    case 'mesh':
      return fill.base;
    case 'pattern':
      return fill.colours[0] ?? white;
    case 'image':
      return white;
  }
};

const fresh = (style: Exclude<BackgroundStyle, 'image'>, colour: Colour): PanoramaFill => {
  const other = partner(colour);
  switch (style) {
    case 'solid':
      return { type: 'solid', colour };
    case 'gradient':
      return { type: 'gradient', kind: 'linear', angle: ranges.gradientAngle.default, stops: [{ colour, position: 0 }, { colour: other, position: 1 }] };
    case 'mesh':
      return { type: 'mesh', base: colour, glows: [{ colour: other, ...glowSpots[0], radius: ranges.glowRadius.default, opacity: glowOpacity }] };
    case 'pattern':
      return { type: 'pattern', patternId: 'dots', scale: ranges.patternScale.default, opacity: patternOpacity, colours: [colour, other] };
  }
};

/**
 * The fill after switching to `style`. A style used earlier in the visit comes back as it was (`remembered`); otherwise it starts from the
 * current first colour. The grain always carries over. Null for an image with no image to show.
 */
export const switchStyle = (current: PanoramaFill, style: BackgroundStyle, remembered: PanoramaFill | undefined): PanoramaFill | null => {
  const base = remembered?.type === style ? remembered : style === 'image' ? null : fresh(style, firstColour(current));
  if (!base) return null;
  if (current.grain !== undefined) return { ...base, grain: current.grain };
  const rest = { ...base };
  delete rest.grain;
  return rest;
};

const roundStep = (value: number): number => Math.round(value / ranges.stopPosition.step) * ranges.stopPosition.step;
const clampPosition = (value: number): number => Math.min(ranges.stopPosition.max, Math.max(ranges.stopPosition.min, Number(roundStep(value).toFixed(2))));

const colourAt = (stops: readonly GradientStop[], position: number): Colour => {
  const sorted = [...stops].sort((a, b) => a.position - b.position);
  const after = sorted.findIndex((stop) => stop.position >= position);
  const right = sorted[after === -1 ? sorted.length - 1 : after];
  const left = after > 0 ? sorted[after - 1] : right;
  if (!left || !right) return white;
  const span = right.position - left.position;
  return mix(left.colour, right.colour, span === 0 ? 0 : (position - left.position) / span);
};

// The middle of the widest gap between stops, ends included.
const widestGapMiddle = (stops: readonly GradientStop[]): number => {
  const points = [...new Set([0, 1, ...stops.map((stop) => stop.position)])].sort((a, b) => a - b);
  let best = { width: -1, middle: barMiddle };
  for (let i = 1; i < points.length; i += 1) {
    const width = (points[i] ?? 0) - (points[i - 1] ?? 0);
    if (width > best.width) best = { width, middle: ((points[i] ?? 0) + (points[i - 1] ?? 0)) / 2 };
  }
  return best.middle;
};

// The nearest position on the step grid that no stop holds, searching toward the middle first.
const freePosition = (stops: readonly GradientStop[], wanted: number): number => {
  const taken = new Set(stops.map((stop) => clampPosition(stop.position)));
  const start = clampPosition(wanted);
  for (let offset = 0; offset <= 1; offset = Number((offset + ranges.stopPosition.step).toFixed(2))) {
    const inward = start <= barMiddle ? 1 : -1;
    for (const candidate of [start + offset * inward, start - offset * inward].map(clampPosition)) if (!taken.has(candidate)) return candidate;
  }
  return start;
};

/** Adds a stop at `at` (the widest gap without it) in the colour the gradient has there; null at the largest stop count. */
export const addStop = (stops: readonly GradientStop[], at?: number): { stops: GradientStop[]; index: number } | null => {
  if (stops.length >= ranges.stopCount.max) return null;
  const position = freePosition(stops, at ?? widestGapMiddle(stops));
  return { stops: [...stops, { colour: colourAt(stops, position), position }], index: stops.length };
};

export const removeStop = (stops: readonly GradientStop[], index: number): GradientStop[] | null =>
  stops.length <= ranges.stopCount.min || index < 0 || index >= stops.length ? null : stops.filter((_, i) => i !== index);

/** The stop keeps its index, so focus and a drag stay on it when it passes another stop. */
export const moveStop = (stops: readonly GradientStop[], index: number, position: number): GradientStop[] | null =>
  index < 0 || index >= stops.length ? null : stops.map((stop, i) => (i === index ? { ...stop, position: clampPosition(position) } : stop));

/** Adds a glow at a spot no other glow holds; null at the largest glow count. */
export const addGlow = (glows: readonly MeshGlow[]): MeshGlow[] | null => {
  if (glows.length >= ranges.glowCount.max) return null;
  const free = (spot: { x: number; y: number }): boolean => !glows.some((glow) => glow.x === spot.x && glow.y === spot.y);
  const spot = glowSpots.find(free) ?? { x: ranges.position.default, y: Number((extraGlowTop + glows.length * extraGlowGap).toFixed(2)) };
  return [...glows, { colour: glowColours[glows.length % glowColours.length] ?? white, ...spot, radius: ranges.glowRadius.default, opacity: glowOpacity }];
};

export const removeGlow = (glows: readonly MeshGlow[], index: number): MeshGlow[] | null =>
  index < 0 || index >= glows.length ? null : glows.filter((_, i) => i !== index);

export type PanoramaRun = { ok: true; slideIds: Id[] } | { ok: false; reason: 'single' | 'few' | 'gap' };

/** Whether the chosen slides can share a panorama: two or more, side by side in `order` (the size group's strip). */
export const panoramaRun = (order: readonly Id[], chosen: readonly Id[]): PanoramaRun => {
  if (new Set(chosen).size < 2) return { ok: false, reason: order.length < 2 ? 'single' : 'few' };
  const at = chosen.map((id) => order.indexOf(id));
  if (at.includes(-1)) return { ok: false, reason: 'gap' };
  const first = Math.min(...at);
  const slideIds = order.slice(first, Math.max(...at) + 1);
  return slideIds.every((id) => chosen.includes(id)) ? { ok: true, slideIds } : { ok: false, reason: 'gap' };
};

let shown: { projectId: Id; images: Map<Id, AssetHash> } | null = null;

/** The image each slide last showed in the Background section; a different project starts with none. */
export const imagesShownFor = (projectId: Id): Map<Id, AssetHash> => {
  if (shown?.projectId !== projectId) shown = { projectId, images: new Map() };
  return shown.images;
};
