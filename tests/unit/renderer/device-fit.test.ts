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
    ['a 6.3 inch store screenshot', 1206, 2622, 'phone-6-3-island'],
    ['a 6.3 inch store screenshot at the alternate size', 1179, 2556, 'phone-6-3-island'],
    ['a 6.3 inch store screenshot taken in landscape', 2622, 1206, 'phone-6-3-island'],
    ['a 6.9 inch store screenshot', 1320, 2868, 'phone-6-9-island'],
    ['a 16:9 phone screenshot of the other store', 1080, 1920, 'phone-16x9-punch'],
    ['a 13 inch tablet screenshot', 2064, 2752, 'tablet-13'],
    ['a store size a few pixels off', 1208, 2620, 'phone-6-3-island'],
  ])('matches %s to the device that stands for that store size', (_name, width, height, id) => {
    expect(fittingDevice({ width, height })?.id).toBe(id);
  });

  it.each([
    ['a square picture', 1000, 1000],
    ['a wide banner', 3000, 600],
  ])('matches nothing for %s', (_name, width, height) => {
    expect(fittingDevice({ width, height })).toBeUndefined();
  });
});
