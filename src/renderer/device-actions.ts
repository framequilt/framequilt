import type { Device } from '../shared/devices/devices';
import type { DeviceLayer, Id, Layer, Point } from '../shared/model/types';
import { rangeValue } from '../shared/ranges';
import { centreOf, deviceBox, deviceSize, finishFor, presetPlacements, screenSize, shownDevice, type Box, type Placement } from './device-layout';
import { firstTilt, type DevicePreset } from './device-presets';
import type { Size } from './engine/mapping';
import { newDeviceLayer } from './layers';
import type { Command } from './state/commands';
import type { EditorStore } from './state/store';
import { parentOf } from './state/tree';

const current = (store: EditorStore): { layers: readonly Layer[]; design: Size | undefined } => {
  const { project, slideId } = store.getState();
  const slide = project.slides.find((candidate) => candidate.id === slideId);
  return { layers: slide?.layers ?? [], design: project.sizeGroups.find((group) => group.id === slide?.groupId)?.designSpace };
};

const devicesOn = (store: EditorStore): DeviceLayer[] => current(store).layers.filter((layer) => layer.type === 'device');

const run = (store: EditorStore, commands: readonly Command[], gestureId: string, label: string): void => {
  for (const command of commands) store.dispatch({ ...command, gestureId, label });
};

const offsetAt = ({ x, y }: Point): Point => ({ x: rangeValue(x, 'fitOffset'), y: rangeValue(y, 'fitOffset') });

// The screenshot's pan is stored in design units, so it follows the screen to keep the same part of the picture in view.
const boxCommands = (layer: DeviceLayer, box: Box, deviceId = layer.deviceId): Command[] => {
  const { x, y } = layer.screenshotOffset;
  const before = screenSize(layer);
  const after = screenSize({ ...layer, ...box, deviceId });
  return [
    { type: 'resizeLayer', layerId: layer.id, x: box.x, y: box.y, w: box.w, h: box.h },
    ...(x !== 0 || y !== 0
      ? [{ type: 'setLayerProps' as const, layerIds: [layer.id], patch: { type: 'device' as const, screenshotOffset: offsetAt({ x: (x * after.x) / before.x, y: (y * after.y) / before.y }) } }]
      : []),
  ];
};

/** Changes the devices to another model as one undo step: each keeps its screenshot, tilt, centre and size on the slide. */
export const setModel = (store: EditorStore, layers: readonly DeviceLayer[], device: Device): void => {
  const { design } = current(store);
  if (!design) return;
  const commands = layers.flatMap((layer): Command[] => [
    {
      type: 'setLayerProps',
      layerIds: [layer.id],
      // A name nobody changed says which model it is, so it follows the model.
      patch: { type: 'device', deviceId: device.id, finishId: finishFor(device, layer.finishId), ...(layer.name === shownDevice(layer)?.label && !layer.locked ? { name: device.label } : {}) },
    },
    ...boxCommands(layer, deviceBox(design, device, deviceSize(design, layer), centreOf(layer)), device.id),
  ]);
  run(store, commands, crypto.randomUUID(), 'history.deviceModel');
};

/** Sets how large the frames are on the slide, each about its own centre. */
export const setSize = (store: EditorStore, layers: readonly DeviceLayer[], size: number, gestureId: string): void => {
  const { design } = current(store);
  if (!design) return;
  const commands = layers.flatMap((layer) => {
    const device = shownDevice(layer);
    return device ? boxCommands(layer, deviceBox(design, device, size, centreOf(layer))) : [];
  });
  run(store, commands, gestureId, 'history.deviceSize');
};

/** Moves the centre of every frame along one axis; `at` is a fraction of the slide. */
export const setCentre = (store: EditorStore, layers: readonly DeviceLayer[], axis: 'x' | 'y', at: number, gestureId: string): void => {
  const { design } = current(store);
  if (!design) return;
  const commands = layers.map(({ id, x, y, w, h }): Command => ({ type: 'resizeLayer', layerId: id, w, h, x: axis === 'x' ? at * design.width - w / 2 : x, y: axis === 'y' ? at * design.height - h / 2 : y }));
  run(store, commands, gestureId, 'history.devicePosition');
};

/** Tilts the frames about one axis and turns the 3D style on, the only one that shows a tilt. */
export const setTilt = (store: EditorStore, layers: readonly DeviceLayer[], axis: 'x' | 'y', degrees: number, gestureId: string): void => {
  const commands = layers.map((layer): Command => ({ type: 'setLayerProps', layerIds: [layer.id], patch: { type: 'device', style: '3d', tilt: { ...layer.tilt, [axis]: degrees } } }));
  run(store, commands, gestureId, 'history.deviceTilt');
};

/** Changes flat or 3D; a frame that has no tilt gets one with 3D, or the change would not show. */
export const setStyle = (store: EditorStore, layers: readonly DeviceLayer[], style: DeviceLayer['style']): void => {
  const commands = layers.map((layer): Command => {
    const untilted = layer.tilt.x === 0 && layer.tilt.y === 0;
    return { type: 'setLayerProps', layerIds: [layer.id], patch: { type: 'device', style, ...(style === '3d' && untilted ? { tilt: firstTilt } : {}) } };
  });
  run(store, commands, crypto.randomUUID(), 'history.deviceStyle');
};

/** Moves the screenshots inside their screens along one axis; `at` is a fraction of the screen. */
export const setPan = (store: EditorStore, layers: readonly DeviceLayer[], axis: 'x' | 'y', at: number, gestureId: string): void => {
  const commands = layers.map((layer): Command => ({
    type: 'setLayerProps',
    layerIds: [layer.id],
    patch: { type: 'device', screenshotOffset: offsetAt({ ...layer.screenshotOffset, [axis]: at * screenSize(layer)[axis] }) },
  }));
  run(store, commands, gestureId, 'history.screenshotPan');
};

/** Adds a device in the middle of the slide and selects it. */
export const addDevice = (store: EditorStore, device: Device): void => {
  const { design } = current(store);
  if (design) store.dispatch({ type: 'addLayer', layer: newDeviceLayer(design, device, null), label: 'history.addDevice' });
};

const placeCommands = (layer: DeviceLayer, { rotation, style, tilt, ...box }: Placement): Command[] => [
  ...boxCommands(layer, box),
  { type: 'rotateLayers', layerIds: [layer.id], rotation },
  { type: 'setLayerProps', layerIds: [layer.id], patch: { type: 'device', style, tilt } },
];

/** The devices a preset places, back to front: those in `first` before the slide's others, as many as it has slots. */
const targetsOf = (devices: readonly DeviceLayer[], preset: DevicePreset, first: ReadonlySet<Id>): DeviceLayer[] => {
  const chosen = new Set([...devices.filter((layer) => first.has(layer.id)), ...devices.filter((layer) => !first.has(layer.id))].slice(0, preset.slots.length));
  return devices.filter((layer) => chosen.has(layer));
};

const modelsOf = (layers: readonly DeviceLayer[]): Device[] => layers.flatMap((layer) => shownDevice(layer) ?? []);

/**
 * Places the slide's devices as the preset says, in one undo step; a preset for two adds a copy of a lone device without its
 * screenshot. Returns how many devices it left where they were.
 */
export const applyPreset = (store: EditorStore, preset: DevicePreset): number => {
  const { design } = current(store);
  const { selection } = store.getState();
  const first = new Set(selection);
  const gestureId = crypto.randomUUID();
  const label = 'history.deviceLayout';
  const [lone, ...others] = devicesOn(store);
  if (!design || !lone) return 0;
  if (others.length === 0 && preset.slots.length === 2) {
    store.dispatch({ type: 'addLayer', layer: { ...lone, screenshotAsset: null }, gestureId, label });
    const [added] = store.getState().selection;
    const { layers } = current(store);
    // Behind the first one, so the screenshot stays in front; a device in a group has no neighbours on the slide.
    if (added !== undefined && !parentOf(layers, lone.id)) {
      const grouped = new Set(layers.flatMap((layer) => (layer.type === 'group' ? layer.children : [])));
      const at = layers.filter((layer) => !grouped.has(layer.id)).findIndex((layer) => layer.id === lone.id);
      store.dispatch({ type: 'reorderLayer', layerId: added, to: at, gestureId, label });
    }
    // Before the last edit of the step, so redo brings the same selection back.
    store.dispatch({ type: 'select', layerIds: selection });
  }
  const devices = devicesOn(store);
  const targets = targetsOf(devices, preset, first);
  const placements = presetPlacements(preset, design, modelsOf(targets));
  run(store, targets.flatMap((layer, index) => (placements[index] ? placeCommands(layer, placements[index]) : [])), gestureId, label);
  return devices.length - targets.length;
};

const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.5;

/** Whether the slide's devices stand as the preset would place them. */
export const presetShown = (preset: DevicePreset, design: Size, devices: readonly DeviceLayer[], first: ReadonlySet<Id>): boolean => {
  const targets = targetsOf(devices, preset, first);
  if (targets.length < preset.slots.length) return false;
  const placements = presetPlacements(preset, design, modelsOf(targets));
  return targets.every((layer, index) => {
    const place = placements[index];
    return (
      place !== undefined &&
      (['x', 'y', 'w', 'h', 'rotation'] as const).every((key) => near(layer[key], place[key])) &&
      layer.style === place.style &&
      near(layer.tilt.x, place.tilt.x) &&
      near(layer.tilt.y, place.tilt.y)
    );
  });
};
