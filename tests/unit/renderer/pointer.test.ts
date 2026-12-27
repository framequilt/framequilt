import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followPointer } from '../../../src/renderer/pointer';

let target: EventTarget;

beforeEach(() => {
  target = new EventTarget();
  vi.stubGlobal('window', target);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const send = (type: string, clientX: number, buttons: number, pointerId = 1): void => {
  target.dispatchEvent(Object.assign(new Event(type), { pointerId, clientX, clientY: 5, buttons }));
};

// Follows a pointer pressed at 10,5 and lists what the drag was told.
const follow = (): string[] => {
  const calls: string[] = [];
  followPointer(
    { pointerId: 1, clientX: 10, clientY: 5 },
    {
      move: (event) => calls.push(`move ${String(event.clientX)}`),
      end: (event, released) => calls.push(`${released ? 'release' : 'cancel'} ${String(event.clientX)}`),
    },
  );
  return calls;
};

describe('followPointer', () => {
  it('moves to the place of the release when moves before it were lost', () => {
    const calls = follow();
    send('pointermove', 20, 1);
    send('pointermove', 300, 0);
    send('pointerup', 40, 0);
    expect(calls).toEqual(['move 20', 'move 40', 'release 40']);
  });

  it('moves to the place of the release when every move was lost', () => {
    const calls = follow();
    send('pointerup', 40, 0);
    expect(calls).toEqual(['move 40', 'release 40']);
  });

  it('adds no move when the pointer is released where it last was', () => {
    const click = follow();
    send('pointerup', 10, 0);
    expect(click).toEqual(['release 10']);
    const drag = follow();
    send('pointermove', 20, 1);
    send('pointerup', 20, 0);
    expect(drag).toEqual(['move 20', 'release 20']);
  });

  it('adds no move when the pointer is cancelled', () => {
    const calls = follow();
    send('pointermove', 20, 1);
    send('pointercancel', 0, 0);
    expect(calls).toEqual(['move 20', 'cancel 0']);
  });
});
