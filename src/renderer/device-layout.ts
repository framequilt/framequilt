import { devicePack, getDevice, type Device } from '../shared/devices/devices';
import type { DeviceLayer, Layer, Point } from '../shared/model/types';
import { ranges } from '../shared/ranges';
import type { DevicePreset } from './device-presets';
import { frameExtent } from './engine/device-frame';
import { rotatedBounds } from './engine/geometry';
import type { Size } from './engine/mapping';
import { descendantsOf } from './state/tree';

export type Box = { x: number; y: number; w: number; h: number };

/** The device the slide shows for a layer: a model the pack lacks is drawn as its first device. */
export const shownDevice = (layer: DeviceLayer): Device | undefined => getDevice(layer.deviceId) ?? devicePack.devices[0];

// Design units per device unit when the frame is as large as fits on the slide.
const fullScale = (design: Size, frame: { w: number; h: number }): number => Math.min(design.width / frame.w, design.height / frame.h);

/** The box of a frame of `size` (1 touches the slide's edges) about `centre`, the slide's middle without it. */
export const deviceBox = (design: Size, device: Device, size: number = ranges.deviceSize.default, centre: Point = { x: design.width / 2, y: design.height / 2 }): Box => {
  const frame = frameExtent(device);
  const scale = fullScale(design, frame) * size;
  const w = Math.max(1, Math.round(frame.w * scale));
  const h = Math.max(1, Math.round(frame.h * scale));
  return { x: centre.x - w / 2, y: centre.y - h / 2, w, h };
};

export const centreOf = ({ x, y, w, h }: Box): Point => ({ x: x + w / 2, y: y + h / 2 });

/** How large the layer shows its frame, 1 being the largest that fits on the slide. */
export const deviceSize = (design: Size, layer: DeviceLayer): number => {
  const device = shownDevice(layer);
  if (!device) return ranges.deviceSize.default;
  const frame = frameExtent(device);
  return Math.min(layer.w / frame.w, layer.h / frame.h) / fullScale(design, frame);
};

/** The largest size, in whole hundredths, whose box is still within the limits of a layer. */
export const largestDeviceSize = (design: Size, layer: DeviceLayer): number => {
  const device = shownDevice(layer);
  if (!device) return ranges.deviceSize.max;
  const { w, h } = frameExtent(device);
  return Math.floor((ranges.layerSize.max * 100) / (fullScale(design, { w, h }) * Math.max(w, h))) / 100;
};

/** The screen of a layer in design units, the measure of the screenshot's pan. */
export const screenSize = (layer: DeviceLayer): { x: number; y: number } => {
  const device = shownDevice(layer);
  if (!device) return { x: 1, y: 1 };
  const frame = frameExtent(device);
  const unit = Math.min(layer.w / frame.w, layer.h / frame.h);
  return { x: Math.max(1, device.screen.w * unit), y: Math.max(1, device.screen.h * unit) };
};

/** The finish kept when a layer changes to `device`: the one with the same id, else the device's first. */
export const finishFor = (device: Device, finishId: string): string => (device.finishes.find((finish) => finish.id === finishId) ?? device.finishes[0])?.id ?? finishId;

/** The devices the section works on: the selected ones, also inside a selected group, or every device of the slide when none is selected. */
export const devicesInScope = (layers: readonly Layer[], selection: readonly string[]): { devices: DeviceLayer[]; selected: boolean } => {
  const all = layers.filter((layer): layer is DeviceLayer => layer.type === 'device');
  const chosen = new Set(selection.flatMap((id) => [id, ...descendantsOf(layers, id)]));
  const picked = all.filter((layer) => chosen.has(layer.id));
  return picked.length > 0 ? { devices: picked, selected: true } : { devices: all, selected: false };
};

// A frame this much wider for its height than the slide leaves no room for a second one beside it.
const stackedFrom = 1.5;

export type Placement = Box & Pick<DeviceLayer, 'rotation' | 'style' | 'tilt'>;

/** The place of each device of a preset on a slide, back to front; `devices` gives the model for each slot, the last one again when there are fewer. */
export const presetPlacements = (preset: DevicePreset, design: Size, devices: readonly Device[]): Placement[] => {
  const fallback = devices.at(-1);
  if (!fallback) return [];
  // Frames of one unit area, so two models of a pair look equally large whatever units their packs use.
  const frames = preset.slots.map((slot, index) => {
    const { w, h } = frameExtent(devices[index] ?? fallback);
    const unit = slot.scale / Math.sqrt(w * h);
    return { slot, w: w * unit, h: h * unit };
  });
  const stacked = frames.every(({ w, h }) => w / h > (design.width / design.height) * stackedFrom);
  const boxes = frames.map(({ slot, w, h }) => {
    const x = (stacked ? slot.across : slot.along) * w;
    const y = (stacked ? slot.along : slot.across) * h;
    return { slot, w, h, x, y, bounds: rotatedBounds({ x: x - w / 2, y: y - h / 2, width: w, height: h }, slot.rotation) };
  });
  const left = Math.min(...boxes.map(({ bounds }) => bounds.x));
  const top = Math.min(...boxes.map(({ bounds }) => bounds.y));
  const width = Math.max(...boxes.map(({ bounds }) => bounds.x + bounds.width)) - left;
  const height = Math.max(...boxes.map(({ bounds }) => bounds.y + bounds.height)) - top;
  const { area, cut = 0 } = preset;
  const shown = height * (1 - cut);
  const scale = Math.min((area.w * design.width) / width, (area.h * design.height) / shown);
  const middle = (area.x + area.w / 2) * design.width;
  // A cut device stands on the slide's lower edge; any other is centred in the area.
  const upper = cut > 0 ? (area.y + area.h) * design.height - shown * scale : (area.y + area.h / 2) * design.height - (height * scale) / 2;
  return boxes.map(({ slot, w, h, x, y }) => {
    const size = { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
    const centre = { x: middle + (x - left - width / 2) * scale, y: upper + (y - top) * scale };
    return { x: centre.x - size.w / 2, y: centre.y - size.h / 2, ...size, rotation: slot.rotation, style: slot.style, tilt: slot.tilt };
  });
};
