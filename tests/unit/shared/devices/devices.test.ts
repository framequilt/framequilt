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

describe('getDevice', () => {
  it.each(['generic-phone', 'generic-tablet'])('finds %s', (id) => {
    expect(getDevice(id)?.id).toBe(id);
  });

  it('returns undefined for an unknown id', () => {
    expect(getDevice('no-such-device')).toBeUndefined();
  });
});
