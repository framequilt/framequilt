import { describe, expect, it } from 'vitest';
import { createFrameStore } from '../../../../src/renderer/engine/frame-store';

describe('createFrameStore', () => {
  const setup = () => {
    const painted: string[] = [];
    const keep = createFrameStore<{ bytes: number }>(100, ({ bytes }) => bytes);
    const draw = (key: string, bytes: number) =>
      keep(key, () => {
        painted.push(key);
        return { bytes };
      });
    return { painted, draw };
  };

  it('paints a kept frame once', () => {
    const { painted, draw } = setup();
    expect(draw('a', 40)).toBe(draw('a', 40));
    expect(painted).toEqual(['a']);
  });

  it('drops the least recently used frame when the store is full', () => {
    const { painted, draw } = setup();
    for (const key of ['a', 'b', 'a', 'c', 'a', 'b']) draw(key, 40);
    expect(painted).toEqual(['a', 'b', 'c', 'b']);
  });

  it('keeps a frame of three quarters of the store', () => {
    const { painted, draw } = setup();
    draw('large', 75);
    draw('large', 75);
    expect(painted).toEqual(['large']);
  });

  it('does not keep a larger frame, and leaves the others in place', () => {
    const { painted, draw } = setup();
    draw('a', 40);
    draw('b', 40);
    draw('export', 96);
    draw('export', 96);
    draw('a', 40);
    draw('b', 40);
    expect(painted).toEqual(['a', 'b', 'export', 'export']);
  });

  it('says that a frame is not kept, and only then', () => {
    const keep = createFrameStore<number>(100, (bytes) => bytes);
    const refused: string[] = [];
    for (const [key, bytes] of [['a', 75], ['a', 75], ['export', 76]] as const) keep(key, () => bytes, () => refused.push(key));
    expect(refused).toEqual(['export']);
  });

  it('tells whether a frame is kept without painting it or counting as a use', () => {
    const keep = createFrameStore<number>(100, (bytes) => bytes);
    keep('a', () => 50);
    keep('b', () => 50);
    expect([keep.has('a'), keep.has('c')]).toEqual([true, false]);
    keep('d', () => 50);
    expect([keep.has('a'), keep.has('b'), keep.has('d')]).toEqual([false, true, true]);
  });

  it('hands back every value it drops, once, and none that it still keeps or never kept', () => {
    const discarded: string[] = [];
    const keep = createFrameStore<{ key: string; bytes: number }>(100, ({ bytes }) => bytes, ({ key }) => discarded.push(key));
    for (const [key, bytes] of [['a', 40], ['b', 40], ['a', 40], ['c', 40], ['export', 96], ['d', 75]] as const) keep(key, () => ({ key, bytes }));
    expect(discarded).toEqual(['b', 'a', 'c']);
  });
  it('hands back every value when it is cleared, and has its whole space again', () => {
    const discarded: string[] = [];
    const keep = createFrameStore<{ key: string; bytes: number }>(100, ({ bytes }) => bytes, ({ key }) => discarded.push(key));
    const draw = (key: string) => keep(key, () => ({ key, bytes: 50 }));
    draw('a');
    draw('b');
    keep.clear();
    expect(discarded).toEqual(['a', 'b']);
    draw('c');
    draw('d');
    expect([keep.has('a'), keep.has('c'), keep.has('d')]).toEqual([false, true, true]);
  });
});
