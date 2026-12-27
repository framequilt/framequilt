import type { Device, DevicePart, Side } from '../../shared/devices/devices';

export type Margins = { left: number; top: number; right: number; bottom: number };
export type Key = Extract<DevicePart, { kind: 'button' | 'crown' }>;

// How far buttons stand off the body, as a share of the body's shorter side.
export const protrusionOf = (device: Device): number => Math.min(device.body.w, device.body.h) * 0.009;

export const riseOf = (device: Device, part: Key): number => protrusionOf(device) * (part.kind === 'crown' ? 3.2 : 1);

export const isKey = (part: DevicePart): part is Key => part.kind === 'button' || part.kind === 'crown';

export const spineSide = (device: Device): 'left' | 'right' | undefined => {
  for (const part of device.parts) {
    if (part.kind !== 'hinge') continue;
    if (part.at <= 0) return 'left';
    if (part.at >= device.body.w) return 'right';
  }
  return undefined;
};

/** Device units the frame reaches past each side of its body: buttons, crown, bands, a laptop base, a folded spine. */
export const frameMargins = (device: Device): Margins => {
  const { body } = device;
  const p = protrusionOf(device);
  const margins: Margins = { left: 0, top: 0, right: 0, bottom: 0 };
  const reach = (side: Side, by: number): void => {
    margins[side] = Math.max(margins[side], by);
  };
  for (const part of device.parts) {
    if (isKey(part)) reach(part.side, riseOf(device, part));
    if (part.kind === 'band') reach(part.side, part.length);
    if (part.kind === 'base') {
      reach('left', (part.w - body.w) / 2);
      reach('right', (part.w - body.w) / 2);
      reach('bottom', part.h);
    }
  }
  const spine = spineSide(device);
  if (spine) reach(spine, p * 2.4);
  return margins;
};

/** Size of the whole frame in device units: the body with its buttons, straps or laptop base. */
export const frameExtent = (device: Device): { w: number; h: number } => {
  const margins = frameMargins(device);
  return { w: device.body.w + margins.left + margins.right, h: device.body.h + margins.top + margins.bottom };
};
