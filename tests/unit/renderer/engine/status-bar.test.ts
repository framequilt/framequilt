import { describe, expect, it } from 'vitest';
import { marksWidth, statusBarPlace } from '../../../../src/renderer/engine/status-bar';
import { devicePack, getDevice, type Device } from '../../../../src/shared/devices/devices';
import { deviceLimits } from '../../../render/device-limits';

const named = (id: string): Device => {
  const device = getDevice(id);
  if (!device) throw new Error(`No device ${id}`);
  return device;
};
const placed = (device: Device) => {
  const place = statusBarPlace(device);
  if (!place) throw new Error(`No status bar on ${device.id}`);
  return place;
};
const cutouts = ({ parts }: Device) => parts.flatMap((part) => (part.kind === 'island' || part.kind === 'notch' || part.kind === 'punch-hole' ? [part] : []));
// Half the height of the marks in font sizes.
const half = 0.35;

describe('statusBarPlace', () => {
  it.each(devicePack.devices.map((device) => [device.id, device] as const))('%s has a status bar unless it is a watch or a laptop', (_id, device) => {
    expect(statusBarPlace(device) !== undefined).toBe(device.kind !== 'watch' && device.kind !== 'laptop');
  });

  const shown = [...devicePack.devices, ...deviceLimits].filter((device) => statusBarPlace(device));
  it.each(shown.map((device) => [device.id, device] as const))('%s keeps the time and the marks on the screen, clear of the cut-out and the round corners', (_id, device) => {
    const { size, y, marksX, time } = placed(device);
    const { screen } = device;
    const top = y - half * size;
    const right = marksX + marksWidth * size;
    expect(top).toBeGreaterThan(screen.y);
    expect(time.to).toBeGreaterThan(time.from);
    expect(marksX).toBeGreaterThan(time.to);
    for (const part of cutouts(device)) {
      if (part.y > y + half * size || part.y + part.h < top) continue;
      expect(time.to).toBeLessThan(part.x);
      expect(marksX).toBeGreaterThan(part.x + part.w);
    }
    const r = screen.cornerRadius;
    const rise = Math.max(0, r - (top - screen.y));
    for (const inward of [time.from - screen.x, screen.x + screen.w - right]) {
      expect(inward).toBeGreaterThan(0);
      if (inward < r) expect(Math.hypot(r - inward, rise)).toBeLessThan(r);
    }
  });

  it('stands level with the cut-out', () => {
    expect(placed(named('phone-6-9-island')).y).toBe(156);
    expect(placed(named('phone-16x9-punch')).y).toBe(114);
  });

  it('centres the time and the marks in the room beside an island, and keeps them at the edges beside a small camera', () => {
    const island = placed(named('phone-6-9-island'));
    expect(island.time.centre).toBe((60 + 530) / 2);
    expect(island.marksX + (marksWidth * island.size) / 2).toBeCloseTo((910 + 1380) / 2, -1);
    const punch = placed(named('phone-16x9-punch'));
    expect(punch.time.centre).toBeUndefined();
    expect(1124 - punch.marksX - marksWidth * punch.size).toBeCloseTo(punch.time.from - 44, -1);
  });

  it('is as large on a foldable when it is open as when it is folded', () => {
    expect(placed(named('foldable-open')).size).toBeCloseTo(placed(named('foldable-folded')).size, -1);
  });

  it('shrinks beside a wide notch and is left out when the notch leaves no room', () => {
    const phone = named('phone-6-9-island');
    const notched = (w: number): Device => ({ ...phone, parts: [{ kind: 'notch', x: 60 + (1320 - w) / 2, y: 60, w, h: 100 }] });
    expect(placed(notched(400)).size).toBeCloseTo(1320 * 0.041, 5);
    expect(placed(notched(760)).size).toBeLessThan(1320 * 0.041);
    expect(statusBarPlace(notched(1000))).toBeUndefined();
  });
});
