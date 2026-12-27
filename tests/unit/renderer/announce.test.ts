import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announce, announceWhenDue, listenToAnnouncements } from '../../../src/renderer/announce';

const gapMs = 250;

describe('announce', () => {
  let written: { text: string; at: number }[];
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    written = [];
    stop = listenToAnnouncements((text) => {
      written.push({ text, at: Date.now() });
    });
  });
  afterEach(async () => {
    stop();
    // The queue's state outlives a test, so its last gap must end on this clock.
    await vi.advanceTimersByTimeAsync(gapMs * 4);
    vi.useRealTimers();
  });

  it('writes a single text at once', () => {
    const start = Date.now();
    announce('one');
    expect(written).toEqual([{ text: 'one', at: start }]);
  });

  it('writes both texts of one action, one gap apart', async () => {
    announce('first');
    announce('second');
    await vi.advanceTimersByTimeAsync(gapMs * 4);
    expect(written.map((item) => item.text)).toEqual(['first', 'second']);
    expect((written[1]?.at ?? 0) - (written[0]?.at ?? 0)).toBe(gapMs);
  });

  it('writes the last of twenty texts from one action within two gaps', async () => {
    const start = Date.now();
    for (let index = 1; index <= 20; index += 1) announce(`text ${String(index)}`);
    await vi.advanceTimersByTimeAsync(gapMs * 10);
    expect(written.at(-1)).toEqual({ text: 'text 20', at: start + gapMs * 2 });
  });

  it('drops the waiting texts of earlier actions when a newer one comes', async () => {
    announce('position 2');
    for (let position = 3; position <= 10; position += 1) {
      await vi.advanceTimersByTimeAsync(50);
      announce(`position ${String(position)}`);
    }
    await vi.advanceTimersByTimeAsync(gapMs * 10);
    expect(written.map((item) => item.text)).toEqual(['position 2', 'position 6', 'position 10']);
  });

  it('writes the next text after a reader that throws', async () => {
    announceWhenDue(() => {
      throw new Error('broken reader');
    });
    await vi.advanceTimersByTimeAsync(gapMs);
    announce('still heard');
    await vi.advanceTimersByTimeAsync(gapMs);
    expect(written.map((item) => item.text)).toEqual(['still heard']);
  });
});
