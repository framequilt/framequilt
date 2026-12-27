import { describe, expect, it } from 'vitest';
import { addDevice, applyPreset, presetShown, setCentre, setModel, setPan, setSize, setStyle, setTilt } from '../../../src/renderer/device-actions';
import { centreOf, deviceBox, deviceSize, devicesInScope, largestDeviceSize, screenSize } from '../../../src/renderer/device-layout';
import { devicePresets, type DevicePreset } from '../../../src/renderer/device-presets';
import { frameExtent } from '../../../src/renderer/engine/device-frame';
import { rotatedBounds } from '../../../src/renderer/engine/geometry';
import { newDeviceLayer } from '../../../src/renderer/layers';
import { createEditorStore, type EditorStore } from '../../../src/renderer/state/store';
import { devicePack, getDevice, type Device } from '../../../src/shared/devices/devices';
import en from '../../../src/shared/locales/en.json';
import type { DeviceLayer, Layer } from '../../../src/shared/model/types';
import { layerInRange, ranges } from '../../../src/shared/ranges';
import { deps, group, projectWith, shape } from './state/fixtures';

const portrait = { width: 1320, height: 2868 };
const landscape = { width: 2853, height: 2007 };
const tablet = { width: 2064, height: 2752 };
const designs = [['portrait', portrait], ['tablet', tablet], ['landscape', landscape]] as const;

const deviceOf = (id: string): Device => {
  const device = getDevice(id);
  if (!device) throw new Error(`The pack needs ${id}`);
  return device;
};
const phone = deviceOf('phone-6-9-island');
const laptop = deviceOf('laptop-notch');
const watch = deviceOf('watch');

const device = (id: string, extra: Partial<DeviceLayer> = {}, model = phone, design = portrait): DeviceLayer => ({ ...newDeviceLayer(design, model, 'a'.repeat(64)), id, ...extra });

const editor = (layers: Layer[], design = portrait): EditorStore => {
  const project = projectWith(layers);
  const asset = { sha256: 'a'.repeat(64), ext: 'png' as const, kind: 'image' as const, width: 1320, height: 2868 };
  return createEditorStore({ ...project, assets: [asset], sizeGroups: project.sizeGroups.map((sizeGroup) => ({ ...sizeGroup, designSpace: design })) }, deps());
};
const layers = (store: EditorStore): Layer[] => store.getState().project.slides[0]?.layers ?? [];
const devices = (store: EditorStore): DeviceLayer[] => layers(store).filter((layer) => layer.type === 'device');
const only = (store: EditorStore): DeviceLayer => {
  const [first] = devices(store);
  if (!first) throw new Error('no device');
  return first;
};
const preset = (id: string): DevicePreset => {
  const found = devicePresets.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no preset ${id}`);
  return found;
};
const undoesInOneStep = (store: EditorStore, before: unknown): void => {
  const after = store.getState().project;
  store.undo();
  expect(store.getState().project).toBe(before);
  store.redo();
  expect(store.getState().project).toBe(after);
};

describe('setModel', () => {
  it('keeps the screenshot, tilt, centre and size on the slide, gives the box the shape of the new frame, and is one undo step', () => {
    const store = editor([device('d', { x: 300, y: 500, rotation: 12, style: '3d', tilt: { x: 5, y: -20 } })]);
    const before = store.getState().project;
    const old = only(store);
    setModel(store, [old], laptop);
    const now = only(store);
    const frame = frameExtent(laptop);
    expect(now).toMatchObject({ deviceId: laptop.id, screenshotAsset: old.screenshotAsset, rotation: 12, style: '3d', tilt: { x: 5, y: -20 }, name: laptop.label });
    expect(now.w / now.h).toBeCloseTo(frame.w / frame.h, 2);
    expect(centreOf(now)).toEqual(centreOf(old));
    expect(deviceSize(portrait, now)).toBeCloseTo(deviceSize(portrait, old), 2);
    undoesInOneStep(store, before);
  });

  it('keeps a finish the new model has and takes its first one otherwise', () => {
    const pairs = devicePack.devices.flatMap((from) => devicePack.devices.flatMap((to) => from.finishes.map((finish) => ({ from, to, finish }))));
    for (const { from, to, finish } of pairs) {
      const store = editor([device('d', { finishId: finish.id }, from)]);
      setModel(store, devices(store), to);
      const kept = to.finishes.some((candidate) => candidate.id === finish.id);
      expect(only(store).finishId, `${from.id} ${finish.id} to ${to.id}`).toBe(kept ? finish.id : to.finishes[0]?.id);
    }
  });

  it('keeps a name the user gave the layer', () => {
    const store = editor([device('d', { name: 'Hero' })]);
    setModel(store, devices(store), watch);
    expect(only(store).name).toBe('Hero');
  });

  it('gives a layer with an unknown model a known one', () => {
    const store = editor([device('d', { deviceId: 'gone', finishId: 'gone' })]);
    expect(deviceSize(portrait, only(store))).toBeGreaterThan(0);
    setModel(store, devices(store), phone);
    expect(only(store)).toMatchObject({ deviceId: phone.id, finishId: phone.finishes[0]?.id });
  });
});

describe('size and position', () => {
  it('sizes each frame about its own centre and keeps the same part of the screenshot in view', () => {
    const store = editor([device('d', { x: 100, screenshotOffset: { x: 60, y: -30 } })]);
    const old = only(store);
    const share = old.screenshotOffset.x / screenSize(old).x;
    setSize(store, [old], 0.4, 'g');
    const now = only(store);
    expect(deviceSize(portrait, now)).toBeCloseTo(0.4, 2);
    expect(centreOf(now)).toEqual(centreOf(old));
    expect(now.screenshotOffset.x / screenSize(now).x).toBeCloseTo(share, 6);
  });

  it('merges a drag into one undo step', () => {
    const store = editor([device('d')]);
    const before = store.getState().project;
    for (const size of [0.7, 0.6, 0.5]) setSize(store, devices(store), size, 'drag');
    undoesInOneStep(store, before);
  });

  it('puts the centre at a fraction of the slide along one axis and leaves the other', () => {
    const store = editor([device('d', { x: 11, y: 22 })]);
    const old = only(store);
    setCentre(store, [old], 'x', 0.25, 'g');
    expect(centreOf(only(store))).toEqual({ x: portrait.width * 0.25, y: centreOf(old).y });
  });

  it('leaves a locked device as it is', () => {
    const store = editor([device('d', { locked: true })]);
    const before = store.getState().project;
    setSize(store, devices(store), 0.4, 'a');
    setModel(store, devices(store), watch);
    expect(store.getState().project).toBe(before);
  });
});

describe('largestDeviceSize', () => {
  it.each(designs)('is the largest whole percentage whose box a layer may have, on a %s slide', (_, design) => {
    for (const model of devicePack.devices) {
      const largest = largestDeviceSize(design, device('d', {}, model, design));
      const box = deviceBox(design, model, largest);
      expect(Math.max(box.w, box.h)).toBeLessThanOrEqual(ranges.layerSize.max);
      const above = deviceBox(design, model, largest + 0.01);
      expect(Math.max(above.w, above.h)).toBeGreaterThan(ranges.layerSize.max - 1);
    }
  });
});

describe('style and tilt', () => {
  it('turns 3D on when a flat device is tilted, in the same step', () => {
    const store = editor([device('d')]);
    const before = store.getState().project;
    setTilt(store, devices(store), 'y', -30, 'g');
    expect(only(store)).toMatchObject({ style: '3d', tilt: { x: 0, y: -30 } });
    undoesInOneStep(store, before);
  });

  it('tilts a device that has no tilt when 3D is chosen, and keeps a tilt that is there', () => {
    const store = editor([device('a'), device('b', { tilt: { x: 3, y: 4 } })]);
    setStyle(store, devices(store), '3d');
    const [first, second] = devices(store);
    expect(first?.tilt).not.toEqual({ x: 0, y: 0 });
    expect(second?.tilt).toEqual({ x: 3, y: 4 });
    setStyle(store, devices(store), 'flat');
    expect(devices(store).map((layer) => layer.style)).toEqual(['flat', 'flat']);
  });
});

describe('setPan', () => {
  it('stores a fraction of the screen as an offset in design units', () => {
    const store = editor([device('d')]);
    setPan(store, devices(store), 'y', 0.25, 'g');
    const now = only(store);
    expect(now.screenshotOffset).toEqual({ x: 0, y: screenSize(now).y * 0.25 });
  });
});

describe('devicesInScope', () => {
  const all = [device('a'), shape('s'), device('b'), group('g', ['b'])];

  it.each([
    ['every device of the slide when nothing is selected', [], ['a', 'b'], false],
    ['every device when another kind of layer is selected', ['s'], ['a', 'b'], false],
    ['the selected device', ['a'], ['a'], true],
    ['the devices of a selected group', ['g'], ['b'], true],
  ])('gives %s', (_name, selection, ids, selected) => {
    const scope = devicesInScope(all, selection);
    expect(scope.devices.map((layer) => layer.id)).toEqual(ids);
    expect(scope.selected).toBe(selected);
  });
});

describe('device presets', () => {
  it('are the five layouts, each with a name in the catalog and values inside the field ranges', () => {
    expect(devicePresets.map(({ id }) => id)).toEqual(['centre', 'angled-pair', 'cropped-bottom', 'floating', 'duo']);
    for (const { name, slots } of devicePresets) {
      expect((en as Record<string, string>)[name]).toBeTypeOf('string');
      for (const slot of slots) {
        expect(Math.abs(slot.rotation)).toBeLessThanOrEqual(ranges.deviceRotation.max);
        expect(Math.max(Math.abs(slot.tilt.x), Math.abs(slot.tilt.y))).toBeLessThanOrEqual(ranges.tilt.max);
      }
    }
  });

  const cases = devicePresets.flatMap((entry) => designs.flatMap(([name, design]) => [phone, laptop, watch].map((model) => [entry.id, model.id, name, entry, model, design] as const)));

  it.each(cases)('%s keeps %s on a %s slide, except for the part it cuts at the lower edge', (_id, _model, _name, entry, model, design) => {
    const store = editor([device('d', {}, model, design)], design);
    expect(applyPreset(store, entry)).toBe(0);
    const placed = devices(store);
    expect(placed).toHaveLength(entry.slots.length);
    for (const layer of placed) {
      expect(layerInRange(layer)).toBe(true);
      const bounds = rotatedBounds({ x: layer.x, y: layer.y, width: layer.w, height: layer.h }, layer.rotation);
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.y).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(design.width);
      if (entry.cut === undefined) expect(bounds.y + bounds.height).toBeLessThanOrEqual(design.height);
      else expect((bounds.y + bounds.height - design.height) / bounds.height).toBeCloseTo(entry.cut, 2);
      const frame = frameExtent(model);
      expect(layer.w / layer.h).toBeCloseTo(frame.w / frame.h, 1);
    }
    expect(presetShown(entry, design, placed, new Set())).toBe(true);
  });

  it.each(designs)('centres one device at 80 %% of the slide on %s', (_name, design) => {
    const store = editor([device('d', { x: 5, y: 5, rotation: 30, style: '3d', tilt: { x: 9, y: 9 } }, phone, design)], design);
    applyPreset(store, preset('centre'));
    const now = only(store);
    expect(deviceSize(design, now)).toBeCloseTo(0.8, 2);
    expect(Math.abs(centreOf(now).x - design.width / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(centreOf(now).y - design.height / 2)).toBeLessThanOrEqual(1);
    expect(now).toMatchObject({ rotation: 0, style: 'flat', tilt: { x: 0, y: 0 } });
  });

  it('adds a second device of the same model and finish without a screenshot, right behind the first, in one undo step that keeps the selection', () => {
    const store = editor([shape('back'), device('d', { finishId: phone.finishes[1]?.id ?? '' }), shape('front')]);
    store.dispatch({ type: 'select', layerIds: ['d'] });
    const before = store.getState().project;
    expect(applyPreset(store, preset('duo'))).toBe(0);
    expect(layers(store).map((layer) => layer.type)).toEqual(['shape', 'device', 'device', 'shape']);
    const [second, first] = devices(store);
    expect(first).toMatchObject({ id: 'd', screenshotAsset: 'a'.repeat(64) });
    expect(second).toMatchObject({ deviceId: phone.id, finishId: phone.finishes[1]?.id, screenshotAsset: null });
    expect(store.getState().selection).toEqual(['d']);
    undoesInOneStep(store, before);
    expect(store.getState().selection).toEqual(['d']);
  });

  it('places both devices of a slide that has two and adds none', () => {
    const store = editor([device('a'), device('b', {}, watch)]);
    applyPreset(store, preset('angled-pair'));
    const [first, second] = devices(store);
    expect(devices(store)).toHaveLength(2);
    expect([first?.rotation, second?.rotation]).toEqual([-5, 5]);
    expect([first?.tilt.y, second?.tilt.y]).toEqual([24, -24]);
  });

  it('places only the selected device with a preset for one, and tells how many it left', () => {
    const store = editor([device('a', { x: 3 }), device('b', { x: 4 })]);
    store.dispatch({ type: 'select', layerIds: ['b'] });
    const [untouched] = devices(store);
    expect(applyPreset(store, preset('floating'))).toBe(1);
    expect(devices(store)[0]).toBe(untouched);
    expect(devices(store)[1]?.rotation).toBe(10);
  });

  it('does nothing on a slide without a device', () => {
    const store = editor([shape('s')]);
    applyPreset(store, preset('duo'));
    expect(store.canUndo()).toBe(false);
  });

  it('places a device whose model the pack lacks', () => {
    const store = editor([device('d', { deviceId: 'gone' })]);
    applyPreset(store, preset('duo'));
    expect(devices(store).map((layer) => layer.deviceId)).toEqual(['gone', 'gone']);
  });
});

describe('addDevice', () => {
  it('adds the model at its first finish in the centre layout and selects it', () => {
    const store = editor([shape('s')]);
    addDevice(store, watch);
    const added = only(store);
    expect(added).toMatchObject({ deviceId: watch.id, finishId: watch.finishes[0]?.id, screenshotAsset: null });
    expect(store.getState().selection).toEqual([added.id]);
    expect(presetShown(preset('centre'), portrait, [added], new Set())).toBe(true);
  });
});
