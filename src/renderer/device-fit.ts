import { devicePack, type Device } from '../shared/devices/devices';

/** How far a picture's aspect may differ from a screen's, as a fraction of the screen's aspect, and still fit it. */
export const aspectTolerance = 0.05;

// Short side over long side, so a landscape picture compares with the screen turned on its side.
const shape = (width: number, height: number): number => Math.min(width, height) / Math.max(width, height);

/** The device whose screen shape is closest to the picture's, in either orientation, if one is within the tolerance. */
export const fittingDevice = ({ width, height }: { width: number; height: number }): Device | undefined => {
  const picture = shape(width, height);
  let best: { device: Device; off: number } | undefined;
  for (const device of devicePack.devices) {
    const screen = shape(device.screen.w, device.screen.h);
    const off = Math.abs(picture - screen) / screen;
    if (off <= aspectTolerance && (!best || off < best.off)) best = { device, off };
  }
  return best?.device;
};
