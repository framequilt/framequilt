import { describe, expect, it } from 'vitest';
import { devicePack, getDevice } from '../../../../src/shared/devices/devices';

const hex = /^#[0-9A-F]{6}([0-9A-F]{2})?$/i;

describe('bundled device pack', () => {
  it('has unique device ids', () => {
    const ids = devicePack.devices.map((device) => device.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(devicePack.devices.map((device) => [device.id, device] as const))('%s has positive sizes and radii that fit', (_id, { body, screen }) => {
    for (const box of [body, screen]) {
      expect(box.w).toBeGreaterThan(0);
      expect(box.h).toBeGreaterThan(0);
      expect(box.cornerRadius).toBeGreaterThanOrEqual(0);
      expect(box.cornerRadius).toBeLessThanOrEqual(Math.min(box.w, box.h) / 2);
    }
  });

  it.each(devicePack.devices.map((device) => [device.id, device] as const))('%s keeps its screen inside its body', (_id, { body, screen }) => {
    expect(screen.x).toBeGreaterThan(0);
    expect(screen.y).toBeGreaterThan(0);
    expect(screen.x + screen.w).toBeLessThan(body.w);
    expect(screen.y + screen.h).toBeLessThan(body.h);
  });

  it.each(devicePack.devices.map((device) => [device.id, device] as const))('%s has three finishes with unique ids and hex colours', (_id, { finishes }) => {
    expect(finishes).toHaveLength(3);
    expect(new Set(finishes.map((finish) => finish.id)).size).toBe(3);
    for (const finish of finishes) expect(finish.colour).toMatch(hex);
  });
});

describe('bundled device set', () => {
  const withCutout = (kind: string) => devicePack.devices.filter((device) => device.parts.some((part) => part.kind === kind));
  const standingFor = (w: number, h: number) => devicePack.devices.filter((device) => device.screenshotSizes?.some((size) => size.w === w && size.h === h));

  it.each([
    ['a phone with an island for the 6.9 inch store size', 1320, 2868, 'phone', 'island'],
    ['a phone with an island for the 6.3 inch store size', 1206, 2622, 'phone', 'island'],
    ['the 6.3 inch phone for the alternate 6.3 inch size', 1179, 2556, 'phone', 'island'],
    ['a phone with a punch-hole for the other store', 1080, 1920, 'phone', 'punch-hole'],
    ['a tablet for the 13 inch store size', 2064, 2752, 'tablet', undefined],
    ['an open foldable', 2853, 2007, 'foldable', undefined],
    ['a folded foldable', 1398, 2034, 'foldable', undefined],
  ])('has %s', (_name, w, h, kind, cutout) => {
    const devices = standingFor(w, h);
    expect(devices).toHaveLength(1);
    expect(devices[0]?.kind).toBe(kind);
    if (cutout) expect(withCutout(cutout)).toContain(devices[0]);
  });

  it.each(['watch', 'laptop', 'frameless'])('has a %s', (kind) => {
    expect(devicePack.devices.some((device) => device.kind === kind)).toBe(true);
  });

  it('gives the open foldable a hinge line and the laptop a base', () => {
    expect(standingFor(2853, 2007)[0]?.parts.some((part) => part.kind === 'hinge')).toBe(true);
    expect(devicePack.devices.find((device) => device.kind === 'laptop')?.parts.some((part) => part.kind === 'base')).toBe(true);
  });

  it('has a laptop with a notch', () => {
    expect(withCutout('notch').map((device) => device.kind)).toEqual(['laptop']);
  });

  it('keeps the generic phone first, so unknown devices fall back to it', () => {
    expect(devicePack.devices[0]?.id).toBe('generic-phone');
  });

  // Cover crops the axis where the shapes differ; half the crop falls on each side.
  it.each(devicePack.devices.flatMap((device) => (device.screenshotSizes ?? []).map((size) => [device.id, size.w, size.h, device] as const)))(
    '%s loses under 1 percent on any side of a %d by %d screenshot drawn with cover',
    (_id, w, h, { screen }) => {
      const picture = w / h;
      const shape = screen.w / screen.h;
      const cropped = 1 - Math.min(picture, shape) / Math.max(picture, shape);
      expect(cropped / 2).toBeLessThan(0.01);
    },
  );
});

describe('getDevice', () => {
  it.each(['generic-phone', 'generic-tablet'])('finds %s', (id) => {
    expect(getDevice(id)?.id).toBe(id);
  });

  it('returns undefined for an unknown id', () => {
    expect(getDevice('no-such-device')).toBeUndefined();
  });
});
