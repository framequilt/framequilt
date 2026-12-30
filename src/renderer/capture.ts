import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CaptureRefusal, CaptureSource } from '../shared/ipc';
import { announce } from './announce';

export type Captures = {
  busy: readonly CaptureSource[];
  /** Why the last capture gave no picture, as a sentence to show; null once another one starts. */
  refused: string | null;
  take: (source: CaptureSource) => void;
};

/** Takes screenshots from the Simulator or a device and hands each to `add` as a file; `add` must be stable and never reject. */
export const useCaptures = (add: (files: File[]) => Promise<void>): Captures => {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<readonly CaptureSource[]>([]);
  const [refused, setRefused] = useState<string | null>(null);
  // Known at once, where the state is only known after the next draw.
  const running = useRef(new Set<CaptureSource>());

  const take = useCallback(
    (source: CaptureSource): void => {
      if (running.current.has(source)) return;
      const show = (): void => {
        setBusy([...running.current]);
      };
      const refuse = (reason: CaptureRefusal): void => {
        const text = t(reason === 'not-allowed' ? 'section.uploads.capture.not-allowed' : `section.uploads.capture.${source}.${reason}`);
        setRefused(text);
        announce(text);
      };
      running.current.add(source);
      show();
      setRefused(null);
      announce(t(`section.uploads.capture.${source}.busy`));
      void window.framequilt
        .takeCapture(source)
        .then(async (result) => {
          if (!result.ok) refuse('failed');
          else if ('refused' in result.value) refuse(result.value.refused);
          else await add([new File([result.value.png], t(`section.uploads.capture.${source}.file`), { type: 'image/png' })]);
        })
        .finally(() => {
          running.current.delete(source);
          show();
        });
    },
    [add, t],
  );

  return useMemo(() => ({ busy, refused, take }), [busy, refused, take]);
};
