import pack from './generic.json';

export type Material = 'matte' | 'brushed' | 'glossy';
export type Side = 'left' | 'right' | 'top' | 'bottom';

/** Every length is in the device's own units, measured from the body's top left corner; `at` runs along the side from its top or left end. */
export type DevicePart =
  | { kind: 'island' | 'notch' | 'punch-hole'; x: number; y: number; w: number; h: number }
  | { kind: 'camera'; x: number; y: number; d: number }
  | { kind: 'button' | 'crown'; side: Side; at: number; length: number }
  | { kind: 'band'; side: 'top' | 'bottom'; w: number; length: number }
  | { kind: 'hinge'; at: number }
  | { kind: 'base'; w: number; h: number };

/** Body and screen lengths share one unit per device; only their ratios matter when drawn. `depth` is the body's thickness, seen when tilted. */
export type Device = {
  id: string;
  label: string;
  kind: 'phone' | 'foldable' | 'tablet' | 'watch' | 'laptop' | 'frameless';
  body: { w: number; h: number; cornerRadius: number; depth: number };
  screen: { x: number; y: number; w: number; h: number; cornerRadius: number };
  parts: DevicePart[];
  /** Store screenshot sizes in pixels this screen stands for; its shape matches them. */
  screenshotSizes?: { w: number; h: number }[];
  finishes: { id: string; label: string; colour: string; material: Material }[];
};
export type DevicePack = { id: string; name: string; version: string; license: string; devices: Device[] };

export const devicePack = pack as DevicePack;

export const getDevice = (id: string): Device | undefined => devicePack.devices.find((device) => device.id === id);
