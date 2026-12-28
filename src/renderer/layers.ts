import type { Device } from '../shared/devices/devices';
import type { Asset, AssetHash, BadgeLayer, Colour, DeviceLayer, ElementLayer, ImageLayer, Point, Project, ShapeLayer, TextLayer } from '../shared/model/types';
import { ranges, rangeValue } from '../shared/ranges';
import { deviceBox } from './device-layout';

type Design = { width: number; height: number };

const base = { rotation: 0, opacity: 1, locked: false, hidden: false };

// The id is replaced by the addLayer command; this one only satisfies the type.
const placeholderId = '00000000-0000-4000-8000-000000000000';

type Insets = { top: number; right: number; bottom: number; left: number };

/**
 * A text box centred in the part of the slide inside `insets`, the safe area, in design units. While a box in `taken` sits at the
 * same place, it steps down by 8 % of the safe height, starting again at the top of the safe area when it would leave it.
 */
export const newTextLayer = (
  project: Project,
  design: Design,
  name: string,
  text: string,
  insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 },
  taken: readonly Point[] = [],
): TextLayer => {
  const locale = project.locales.find((candidate) => candidate.isDefault) ?? project.locales[0];
  const safe = { width: design.width - insets.left - insets.right, height: design.height - insets.top - insets.bottom };
  const w = Math.round(safe.width * 0.8);
  const h = Math.round(safe.height * 0.16);
  const x = Math.round(insets.left + (safe.width - w) / 2);
  const step = Math.round(safe.height * 0.08);
  let y = Math.round(insets.top + (safe.height - h) / 2);
  // Bounded, so a safe area full of texts gives up and stacks rather than looping.
  for (let tries = 0; tries <= taken.length && taken.some((point) => point.x === x && point.y === y); tries += 1) {
    y = y + step + h > insets.top + safe.height ? Math.round(insets.top) : y + step;
  }
  return {
    ...base,
    id: placeholderId,
    name,
    type: 'text',
    x,
    y,
    w,
    h,
    content: { [locale?.code ?? 'en']: text },
    fontId: 'inter',
    weight: 700,
    size: rangeValue(Math.round(design.width * 0.09), 'textSize'),
    lineHeight: 1.15,
    letterSpacing: -0.01,
    align: 'center',
    colours: { base: '#16181D', highlight: '#3D5AFE', accent: '#E8590C' },
    autoFit: true,
  };
};

const shorterSide = (design: Design): number => Math.min(design.width, design.height);

const centred = (size: Design, side: number, w: number, h: number): { x: number; y: number; w: number; h: number } => {
  const box = { w: Math.round(side * w), h: Math.round(side * h) };
  return { x: Math.round((size.width - box.w) / 2), y: Math.round((size.height - box.h) / 2), ...box };
};

const [blue, orange] = ['#3D5AFE', '#E8590C'];

type ShapeStart = { w: number; h: number; look: (side: number) => Pick<ShapeLayer, 'kind' | 'fill' | 'stroke' | 'cornerRadius'> };

// Width and height count in the side of a square shape.
const shapeStarts = {
  rect: { w: 1, h: 1, look: () => ({ kind: 'rect', fill: blue }) },
  rounded: { w: 1, h: 1, look: (side) => ({ kind: 'rect', fill: blue, cornerRadius: Math.round(side * 0.2) }) },
  ellipse: { w: 1, h: 1, look: () => ({ kind: 'ellipse', fill: orange }) },
  // The largest radius keeps the ends round at any size; a radius past half the height draws as half of it.
  pill: { w: 1.4, h: 0.56, look: () => ({ kind: 'rect', fill: blue, cornerRadius: ranges.cornerRadius.max }) },
  star: { w: 1, h: 0.95, look: () => ({ kind: 'star', fill: orange }) },
  arrow: { w: 1.3, h: 0.8, look: () => ({ kind: 'arrow', fill: blue }) },
  blob: { w: 1.1, h: 1, look: () => ({ kind: 'blob', fill: orange }) },
  ring: { w: 1, h: 1, look: () => ({ kind: 'ring', fill: orange }) },
  line: { w: 1.5, h: 0.1, look: (side) => ({ kind: 'line', stroke: { colour: blue, width: Math.max(1, Math.round(side * 0.045)) } }) },
  burst: { w: 1, h: 1, look: () => ({ kind: 'burst', fill: orange }) },
} as const satisfies Record<string, ShapeStart>;
export type ShapeChoice = keyof typeof shapeStarts;
export const shapeChoices = Object.keys(shapeStarts) as ShapeChoice[];

export const newShapeLayer = (design: Design, choice: ShapeChoice, name: string): ShapeLayer => {
  const side = shorterSide(design) * 0.4;
  const { w, h, look }: ShapeStart = shapeStarts[choice];
  return { ...base, id: placeholderId, name, type: 'shape', ...look(side), ...centred(design, side, w, h) };
};

type BadgeStart = { w: number; h: number; background: Colour; foreground: Colour };

// Width and height count in the slide's shorter side; each pair of colours has a contrast of at least 4.5 to 1.
const badgeStarts = {
  rating: { w: 0.62, h: 0.26, background: '#16181D', foreground: '#FFFFFF' },
  rank: { w: 0.62, h: 0.25, background: '#3D5AFE', foreground: '#FFFFFF' },
  award: { w: 0.62, h: 0.27, background: '#F6E3AE', foreground: '#4A3208' },
  downloads: { w: 0.62, h: 0.25, background: '#0F766E', foreground: '#FFFFFF' },
  review: { w: 0.72, h: 0.38, background: '#FFFFFF', foreground: '#16181D' },
  'editors-choice': { w: 0.66, h: 0.25, background: '#4C1D95', foreground: '#FFFFFF' },
  new: { w: 0.44, h: 0.13, background: '#C2410C', foreground: '#FFFFFF' },
  price: { w: 0.52, h: 0.23, background: '#FDE68A', foreground: '#422006' },
} as const satisfies Record<string, BadgeStart>;
export type BadgeChoice = keyof typeof badgeStarts;
export const badgeChoices = Object.keys(badgeStarts) as BadgeChoice[];

/** A badge whose texts are in `locale`, the project's default one. */
export const newBadgeLayer = (design: Design, badgeType: BadgeChoice, locale: string, texts: { name: string; value: string; label: string }): BadgeLayer => {
  const { w, h, background, foreground } = badgeStarts[badgeType];
  return {
    ...base,
    id: placeholderId,
    name: texts.name,
    type: 'badge',
    badgeType,
    value: { [locale]: texts.value },
    label: { [locale]: texts.label },
    colours: { background, foreground },
    variant: 'filled',
    ...centred(design, shorterSide(design), w, h),
  };
};

export const newElementLayer = (design: Design, packId: string, { id, name }: { id: string; name: string }): ElementLayer => ({
  ...base,
  id: placeholderId,
  name,
  type: 'element',
  packId,
  elementId: id,
  ...centred(design, shorterSide(design) * 0.4, 1, 1),
});

// Share of the slide's width and height a new picture may take, so it never meets the edges.
const fillShare = 0.8;

const fitted = (design: Design, width: number, height: number, largest: number): { w: number; h: number } => {
  const scale = Math.min((fillShare * design.width) / width, (fillShare * design.height) / height, largest);
  return { w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)) };
};

/** A device in the middle of the slide, its box the shape of the whole frame with straps or base. */
export const newDeviceLayer = (design: Design, device: Device, screenshotAsset: AssetHash | null): DeviceLayer => {
  const { x, y, w, h } = deviceBox(design, device);
  const flat = { x: 0, y: 0 };
  return {
    ...base,
    id: placeholderId,
    name: device.label,
    type: 'device',
    x,
    y,
    w,
    h,
    deviceId: device.id,
    finishId: device.finishes[0]?.id ?? '',
    style: 'flat',
    tilt: flat,
    screenshotAsset,
    screenshotFit: 'cover',
    screenshotOffset: flat,
    screenshotScale: 1,
    frameShadow: true,
    glare: false,
  };
};

/**
 * A picture centred on `at` (the slide's centre without it), fitted inside the slide with its aspect kept and never larger than its
 * own pixel size, then moved as little as needed to stay on the slide.
 */
export const newImageLayer = (design: Design, asset: Asset, name: string, at: Point = { x: design.width / 2, y: design.height / 2 }): ImageLayer => {
  const { w, h } = fitted(design, asset.width ?? design.width, asset.height ?? design.height, 1);
  const place = (centre: number, size: number, room: number): number => Math.round(Math.min(Math.max(centre - size / 2, 0), room - size));
  return { ...base, id: placeholderId, name, type: 'image', asset: asset.sha256, fit: 'cover', x: place(at.x, w, design.width), y: place(at.y, h, design.height), w, h };
};
