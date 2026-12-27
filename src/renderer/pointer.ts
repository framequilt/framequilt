type Press = { pointerId: number; clientX: number; clientY: number };
type Follow = {
  move: (event: PointerEvent) => void;
  /** `released` is false when the pointer was cancelled. */
  end: (event: PointerEvent, released: boolean) => void;
};

/**
 * Follows one pressed pointer on the window until release or cancel; the returned function stops it without calling `end`.
 * A move with no button pressed is skipped, and it releases the capture, so a release at a new place first counts as a move.
 */
export const followPointer = ({ pointerId, clientX, clientY }: Press, { move, end }: Follow): (() => void) => {
  let last = { clientX, clientY };
  const moveTo = (event: PointerEvent): void => {
    last = { clientX: event.clientX, clientY: event.clientY };
    move(event);
  };
  const onMove = (event: PointerEvent): void => {
    if (event.pointerId === pointerId && event.buttons !== 0) moveTo(event);
  };
  const stop = (): void => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onEnd, true);
    window.removeEventListener('pointercancel', onEnd, true);
  };
  const onEnd = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) return;
    stop();
    const released = event.type === 'pointerup';
    if (released && (event.clientX !== last.clientX || event.clientY !== last.clientY)) moveTo(event);
    end(event, released);
  };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onEnd, true);
  window.addEventListener('pointercancel', onEnd, true);
  return stop;
};
