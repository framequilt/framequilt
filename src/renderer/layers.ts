import type { Device } from '../shared/devices/devices';
import type { Asset, AssetHash, DeviceLayer, ImageLayer, Point, Project, ShapeLayer, TextLayer } from '../shared/model/types';
import { rangeValue } from '../shared/ranges';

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

export const newShapeLayer = (design: Design, kind: 'rect' | 'ellipse', name: string): ShapeLayer => {
  const side = Math.round(Math.min(design.width, design.height) * 0.4);
  return {
    ...base,
    id: placeholderId,
    name,
    type: 'shape',
    kind,
    x: Math.round((design.width - side) / 2),
    y: Math.round((design.height - side) / 2),
    w: side,
    h: side,
    fill: kind === 'rect' ? '#3D5AFE' : '#E8590C',
  };
};

// Share of the slide's width and height a new device or picture may take, so it never meets the edges.
const fillShare = 0.8;

const fitted = (design: Design, width: number, height: number, largest: number): { w: number; h: number } => {
  const scale = Math.min((fillShare * design.width) / width, (fillShare * design.height) / height, largest);
  return { w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)) };
};

/** A device as large as fits in the middle of the slide, with its aspect kept. */
export const newDeviceLayer = (design: Design, device: Device, screenshotAsset: AssetHash | null): DeviceLayer => {
  const { w, h } = fitted(design, device.body.w, device.body.h, Infinity);
  const flat = { x: 0, y: 0 };
  return {
    ...base,
    id: placeholderId,
    name: device.label,
    type: 'device',
    x: Math.round((design.width - w) / 2),
    y: Math.round((design.height - h) / 2),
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
