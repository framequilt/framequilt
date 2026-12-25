import { describe, expect, it } from 'vitest';
import { pushRecent } from '../../../src/renderer/recents';

describe('pushRecent', () => {
  it('puts the newest item first', () => {
    expect(pushRecent(['b', 'c'], 'a', 12)).toEqual(['a', 'b', 'c']);
  });

  it('moves an item already in the list to the front instead of repeating it', () => {
    expect(pushRecent(['a', 'b', 'c'], 'c', 12)).toEqual(['c', 'a', 'b']);
  });

  it('drops the oldest items past the limit', () => {
    expect(pushRecent(['b', 'c', 'd'], 'a', 3)).toEqual(['a', 'b', 'c']);
  });

  it('leaves the given list unchanged', () => {
    const list = ['b'];
    pushRecent(list, 'a', 12);
    expect(list).toEqual(['b']);
  });
});
