type Follow = {
  move: (event: PointerEvent) => void;
  /** `released` is false when the pointer was cancelled. */
  end: (event: PointerEvent, released: boolean) => void;
};

/**
 * Follows one pressed pointer on the window until it is released or cancelled, so a drag holds even when pointer capture is
 * lost. Moves with no button pressed are skipped: the mouse shares its pointer id with other sources, such as a hover refresh
 * at the system pointer. Returns a function that stops following without calling `end`.
 */
export const followPointer = (pointerId: number, { move, end }: Follow): (() => void) => {
  const onMove = (event: PointerEvent): void => {
    if (event.pointerId === pointerId && event.buttons !== 0) move(event);
  };
  const stop = (): void => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onEnd, true);
    window.removeEventListener('pointercancel', onEnd, true);
  };
  const onEnd = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) return;
    stop();
    end(event, event.type === 'pointerup');
  };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onEnd, true);
  window.addEventListener('pointercancel', onEnd, true);
  return stop;
};
