import type { DeviceLayer, Point } from '../shared/model/types';

/** `along` and `across` move the centre, in the device's own frame sizes. `along` runs down the slide instead of across it when the frames
 * are much wider than the slide, so a pair of them is stacked. */
export type PresetSlot = { along: number; across: number; scale: number; rotation: number; style: DeviceLayer['style']; tilt: Point };

/** `area` is the part of the slide the devices fill, as fractions of it. Slots run from the back to the front.
 * With `cut`, that share of the devices' height hangs below the area. */
export type DevicePreset = {
  id: 'centre' | 'angled-pair' | 'cropped-bottom' | 'floating' | 'duo';
  name: `section.device.preset.${'centre' | 'angledPair' | 'croppedBottom' | 'floating' | 'duo'}`;
  area: { x: number; y: number; w: number; h: number };
  cut?: number;
  slots: readonly [PresetSlot] | readonly [PresetSlot, PresetSlot];
};

const flat = { along: 0, across: 0, scale: 1, rotation: 0, style: 'flat', tilt: { x: 0, y: 0 } } as const;

/** The tilt a device gets when the 3D style is turned on and it has none, so the change shows. */
export const firstTilt: Point = { x: 8, y: -22 };

export const devicePresets: readonly DevicePreset[] = [
  { id: 'centre', name: 'section.device.preset.centre', area: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, slots: [flat] },
  {
    id: 'angled-pair',
    name: 'section.device.preset.angledPair',
    area: { x: 0.02, y: 0.1, w: 0.96, h: 0.8 },
    slots: [
      { ...flat, along: -0.33, across: -0.1, rotation: -5, style: '3d', tilt: { x: 6, y: 24 } },
      { ...flat, along: 0.33, across: 0.1, rotation: 5, style: '3d', tilt: { x: 6, y: -24 } },
    ],
  },
  { id: 'cropped-bottom', name: 'section.device.preset.croppedBottom', area: { x: 0.08, y: 0.3, w: 0.84, h: 0.7 }, cut: 0.22, slots: [flat] },
  { id: 'floating', name: 'section.device.preset.floating', area: { x: 0.08, y: 0.1, w: 0.84, h: 0.8 }, slots: [{ ...flat, rotation: 10, style: '3d', tilt: { x: 16, y: -26 } }] },
  {
    id: 'duo',
    name: 'section.device.preset.duo',
    area: { x: 0.05, y: 0.12, w: 0.9, h: 0.76 },
    slots: [
      { ...flat, along: 0.3, across: -0.06, scale: 0.88 },
      { ...flat, along: -0.3, across: 0.06 },
    ],
  },
];
