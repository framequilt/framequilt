import { useEffect, useRef } from 'react';
import { setDraft } from './canvas/draft';
import type { Draft } from './engine/render';
import { followPointer } from './pointer';

/** Has the preview draw drafts from a press until the pointer is let go, so a drag that repaints much keeps up. */
export const useDraft = (): ((press: Parameters<typeof followPointer>[0], draft: Draft) => void) => {
  const stop = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      if (stop.current) setDraft(undefined);
      stop.current?.();
    },
    [],
  );
  return (press, draft) => {
    stop.current?.();
    setDraft(draft);
    stop.current = followPointer(press, {
      move: () => undefined,
      end: () => {
        stop.current = null;
        setDraft(undefined);
      },
    });
  };
};
