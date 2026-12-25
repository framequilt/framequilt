import { describe, expect, it } from 'vitest';
import { fittingDevice } from '../../../src/renderer/device-fit';

describe('fittingDevice', () => {
  it.each([
    ['an iPhone screenshot', 1290, 2796, 'generic-phone'],
    ['an Android screenshot', 1080, 2400, 'generic-phone'],
    ['a phone screenshot taken in landscape', 2796, 1290, 'generic-phone'],
    ['an iPad screenshot', 2048, 2732, 'generic-tablet'],
    ['an iPad screenshot taken in landscape', 2732, 2048, 'generic-tablet'],
    ['an 11-inch tablet screenshot, inside the tolerance', 1668, 2388, 'generic-tablet'],
  ])('matches %s to the device with that screen shape', (_name, width, height, id) => {
    expect(fittingDevice({ width, height })?.id).toBe(id);
  });

  it.each([
    ['a square picture', 1000, 1000],
    ['an old 16:9 phone screenshot, outside the tolerance', 1080, 1920],
    ['a wide banner', 3000, 600],
  ])('matches nothing for %s', (_name, width, height) => {
    expect(fittingDevice({ width, height })).toBeUndefined();
  });
});
