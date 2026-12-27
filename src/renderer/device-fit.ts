import { devicePack, type Device } from '../shared/devices/devices';

/** How far a picture's aspect may differ from a screen's, as a fraction of the screen's aspect, and still fit it. */
export const aspectTolerance = 0.05;
/** How far each side of a picture may differ from a store size, as a fraction of that side, and still count as that size. */
export const storeSizeTolerance = 0.005;

// Short side over long side, so a landscape picture compares with the screen turned on its side.
const shape = (width: number, height: number): number => Math.min(width, height) / Math.max(width, height);

const near = (value: number, target: number): boolean => Math.abs(value - target) <= target * storeSizeTolerance;

const isStoreSize = (width: number, height: number, size: { w: number; h: number }): boolean =>
  (near(width, size.w) && near(height, size.h)) || (near(width, size.h) && near(height, size.w));

// Store sizes share shapes (1179 by 2556 is within 0.1 percent of 1290 by 2796), so they are matched by pixels, not by shape.
const byShapeCandidates = devicePack.devices.filter((device) => !device.screenshotSizes && (device.kind === 'phone' || device.kind === 'tablet'));

/**
 * A picture of a store size a device stands for picks that device, in either orientation; any other picture picks the plain phone or
 * tablet whose screen shape is closest, if one is within the tolerance.
 */
export const fittingDevice = ({ width, height }: { width: number; height: number }): Device | undefined => {
  const sized = devicePack.devices.find((device) => device.screenshotSizes?.some((size) => isStoreSize(width, height, size)));
  if (sized) return sized;
  const picture = shape(width, height);
  let best: { device: Device; off: number } | undefined;
  for (const device of byShapeCandidates) {
    const screen = shape(device.screen.w, device.screen.h);
    const off = Math.abs(picture - screen) / screen;
    if (off <= aspectTolerance && (!best || off < best.off)) best = { device, off };
  }
  return best?.device;
};
