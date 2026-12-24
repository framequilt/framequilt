import { describe, expect, it } from 'vitest';
import { getSize, sizes } from '../../../../src/shared/model/sizes';

describe('size registry', () => {
  it('has unique ids', () => {
    expect(new Set(sizes.map((size) => size.id)).size).toBe(sizes.length);
  });

  it.each(sizes.map((size) => [size.id, size] as const))('%s has positive integer dimensions and a matching orientation', (_id, size) => {
    expect(Number.isInteger(size.width) && size.width > 0).toBe(true);
    expect(Number.isInteger(size.height) && size.height > 0).toBe(true);
    expect(size.orientation).toBe(size.width > size.height ? 'landscape' : 'portrait');
    expect(['apple', 'google']).toContain(size.store);
    expect(['phone', 'tablet', 'foldable', 'graphic']).toContain(size.kind);
    for (const inset of Object.values(size.safeArea)) expect(Number.isInteger(inset) && inset >= 0).toBe(true);
  });

  it('finds a size by id', () => {
    expect(getSize('iphone-6.9')).toMatchObject({ width: 1320, height: 2868, store: 'apple' });
    expect(getSize('no-such-size')).toBeUndefined();
  });
});
