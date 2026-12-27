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
});
