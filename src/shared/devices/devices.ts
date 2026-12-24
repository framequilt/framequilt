import pack from './generic.json';

/** Body and screen lengths share one unit per device; only their ratios matter when drawn. */
export type Device = {
  id: string;
  label: string;
  kind: 'phone' | 'foldable' | 'tablet' | 'watch' | 'laptop' | 'frameless';
  body: { w: number; h: number; cornerRadius: number };
  screen: { x: number; y: number; w: number; h: number; cornerRadius: number };
  finishes: { id: string; label: string; colour: string }[];
};
export type DevicePack = { id: string; name: string; version: string; license: string; devices: Device[] };

export const devicePack = pack as DevicePack;

export const getDevice = (id: string): Device | undefined => devicePack.devices.find((device) => device.id === id);
