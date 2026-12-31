import type { Background, Layer } from './model/types';

/** Bounds, default and one editing step of a numeric field; `integer` fields take whole numbers only. */
export type FieldRange = { min: number; max: number; step: number; default: number; integer?: true };

/** The one table of numeric limits: the project schema, the store commands and the editor fields all follow it. */
export const ranges = {
  textSize: { min: 12, max: 240, step: 1, default: 96 },
  lineHeight: { min: 0.8, max: 1.6, step: 0.05, default: 1.15 },
  letterSpacing: { min: -0.05, max: 0.2, step: 0.01, default: 0 },
  rotation: { min: -360, max: 360, step: 1, default: 0 },
  // The device panel's rotation; the canvas can still turn a device any way, so files are not limited to it.
  deviceRotation: { min: -45, max: 45, step: 1, default: 0 },
  tilt: { min: -35, max: 35, step: 1, default: 0 },
  /** The width and height of a layer's box, in design units. */
  layerSize: { min: 0, max: 100_000, step: 1, default: 1 },
  /** The device panel's size slider: 1 is the largest frame that fits on the slide. The box may be any layer size. */
  deviceSize: { min: 0.1, max: 2.5, step: 0.01, default: 0.8 },
  /** The device panel's place for a frame's centre, as a fraction of the slide along one axis. */
  devicePosition: { min: -0.5, max: 1.5, step: 0.01, default: 0.5 },
  /** The device panel's zoom and pan of a screenshot; the pan is a fraction of the screen along one axis. Files may hold more, up to the fit ranges. */
  screenshotZoom: { min: 0.25, max: 4, step: 0.01, default: 1 },
  screenshotPan: { min: -1, max: 1, step: 0.01, default: 0 },
  opacity: { min: 0, max: 1, step: 0.01, default: 1 },
  shadowBlur: { min: 0, max: 1000, step: 1, default: 40 },
  shadowOffset: { min: -10_000, max: 10_000, step: 1, default: 0 },
  strokeWidth: { min: 0, max: 1000, step: 1, default: 4 },
  cornerRadius: { min: 0, max: 100_000, step: 1, default: 0 },
  glareStrength: { min: 0, max: 1, step: 0.05, default: 0.5 },
  /** The charge a device's status bar shows, in percent. */
  batteryLevel: { min: 0, max: 100, step: 1, default: 100, integer: true },
  fitScale: { min: 0.01, max: 10, step: 0.01, default: 1 },
  /** An inner offset of a fitted picture, in design units. */
  fitOffset: { min: -100_000, max: 100_000, step: 1, default: 0 },
  starPoints: { min: 3, max: 24, step: 1, default: 5, integer: true },
  starInnerRatio: { min: 0.15, max: 0.9, step: 0.01, default: 0.48 },
  burstPoints: { min: 8, max: 48, step: 1, default: 20, integer: true },
  burstDepth: { min: 0.04, max: 0.5, step: 0.01, default: 0.14 },
  ringThickness: { min: 0.05, max: 0.95, step: 0.01, default: 0.3 },
  arrowHead: { min: 0.15, max: 0.85, step: 0.01, default: 0.42 },
  blobSeed: { min: 0, max: 99_999, step: 1, default: 1, integer: true },
  grain: { min: 0, max: 1, step: 0.01, default: 0 },
  /** A fraction of the slide along one axis. */
  position: { min: 0, max: 1, step: 0.01, default: 0.5 },
  stopCount: { min: 2, max: 16, step: 1, default: 2, integer: true },
  stopPosition: { min: 0, max: 1, step: 0.01, default: 0 },
  gradientAngle: { min: 0, max: 360, step: 1, default: 180 },
  /** A fraction of the larger slide side. */
  gradientRadius: { min: 0, max: 2, step: 0.01, default: 0.75 },
  glowCount: { min: 0, max: 5, step: 1, default: 3, integer: true },
  glowRadius: { min: 0, max: 2, step: 0.01, default: 0.6 },
  backgroundBlur: { min: 0, max: 500, step: 1, default: 0 },
  darken: { min: 0, max: 1, step: 0.01, default: 0 },
  backgroundScale: { min: 1, max: 4, step: 0.01, default: 1 },
  patternScale: { min: 0.1, max: 10, step: 0.1, default: 1 },
} as const satisfies Record<string, FieldRange>;

export type RangeKey = keyof typeof ranges;

type Check = readonly [value: number | undefined, key: RangeKey];

const fits = ([value, key]: Check): boolean => {
  if (value === undefined) return true;
  const range: FieldRange = ranges[key];
  return value >= range.min && value <= range.max && (!range.integer || Number.isInteger(value));
};

// The project schema holds the same pattern and the same limit of 40 characters.
const statusTime = /^\s*(?=\S)\P{C}{0,7}[^\s\p{C}]\s*$/u;

/** Whether a status bar can show the text as its time: 1 to 8 characters, none of them hidden, not counting the spaces around them. */
export const isStatusTime = (text: string): boolean => Array.from(text).length <= 40 && statusTime.test(text);

const ownChecks = (layer: Layer): Check[] => {
  switch (layer.type) {
    case 'text':
      return [[layer.size, 'textSize'], [layer.lineHeight, 'lineHeight'], [layer.letterSpacing, 'letterSpacing'], [layer.outline?.width, 'strokeWidth']];
    case 'device':
      return [
        [layer.tilt.x, 'tilt'],
        [layer.tilt.y, 'tilt'],
        [layer.screenshotScale, 'fitScale'],
        [layer.screenshotOffset.x, 'fitOffset'],
        [layer.screenshotOffset.y, 'fitOffset'],
        [layer.glareStrength, 'glareStrength'],
        [layer.statusBar?.battery, 'batteryLevel'],
      ];
    case 'shape':
      return [
        [layer.stroke?.width, 'strokeWidth'],
        [layer.cornerRadius, 'cornerRadius'],
        [layer.starPoints, 'starPoints'],
        [layer.starInnerRatio, 'starInnerRatio'],
        [layer.burstPoints, 'burstPoints'],
        [layer.burstDepth, 'burstDepth'],
        [layer.ringThickness, 'ringThickness'],
        [layer.arrowHead, 'arrowHead'],
        [layer.blobSeed, 'blobSeed'],
      ];
    case 'image':
      return [[layer.scale, 'fitScale'], [layer.offset?.x, 'fitOffset'], [layer.offset?.y, 'fitOffset']];
    case 'badge':
    case 'element':
    case 'group':
      return [];
  }
};

export const layerInRange = (layer: Layer): boolean =>
  [
    [layer.rotation, 'rotation'] as const,
    [layer.opacity, 'opacity'] as const,
    [layer.shadow?.blur, 'shadowBlur'] as const,
    [layer.shadow?.offsetX, 'shadowOffset'] as const,
    [layer.shadow?.offsetY, 'shadowOffset'] as const,
    ...ownChecks(layer),
  ].every(fits) &&
  (layer.type !== 'device' || layer.statusBar === undefined || isStatusTime(layer.statusBar.time));

const fillChecks = (background: Background): Check[] => {
  switch (background.type) {
    case 'solid':
    case 'panorama':
      return [];
    case 'gradient':
      return [
        [background.stops.length, 'stopCount'],
        ...background.stops.map((stop): Check => [stop.position, 'stopPosition']),
        ...(background.kind === 'linear'
          ? [[background.angle, 'gradientAngle'] as const]
          : [[background.x, 'position'] as const, [background.y, 'position'] as const, [background.radius, 'gradientRadius'] as const]),
      ];
    case 'mesh':
      return [
        [background.glows.length, 'glowCount'],
        ...background.glows.flatMap((glow): Check[] => [[glow.x, 'position'], [glow.y, 'position'], [glow.radius, 'glowRadius'], [glow.opacity, 'opacity']]),
      ];
    case 'image':
      return [
        [background.blur, 'backgroundBlur'],
        [background.darken, 'darken'],
        [background.scale, 'backgroundScale'],
        [background.position.x, 'position'],
        [background.position.y, 'position'],
      ];
    case 'pattern':
      return [[background.scale, 'patternScale'], [background.opacity, 'opacity']];
  }
};

export const backgroundInRange = (background: Background): boolean =>
  [...(background.type === 'panorama' ? [] : [[background.grain, 'grain'] as const]), ...fillChecks(background)].every(fits);

/** The value to draw or show: the default when absent, otherwise clamped into the range and rounded for whole-number fields. */
export const rangeValue = (value: number | undefined, key: RangeKey): number => {
  const range: FieldRange = ranges[key];
  const clamped = Math.min(range.max, Math.max(range.min, value ?? range.default));
  return range.integer ? Math.round(clamped) : clamped;
};
