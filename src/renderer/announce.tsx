import type { TFunction } from 'i18next';
import { useEffect, useRef, useState } from 'react';

const listeners = new Set<(text: string) => void>();
// Texts are written this far apart, so the region shows each one before the next replaces it.
const gapMs = 250;
type Entry = { read: () => string | undefined; action: number };
const queue: Entry[] = [];
let writing = false;
// Calls in one run of script, before its microtasks, come from one user action.
let action = 0;
let inAction = false;

const currentAction = (): number => {
  if (!inAction) {
    inAction = true;
    action += 1;
    queueMicrotask(() => {
      inAction = false;
    });
  }
  return action;
};

const readSafely = (entry: Entry): string | undefined => {
  try {
    return entry.read();
  } catch {
    return undefined;
  }
};

const writeNext = (): void => {
  let text: string | undefined;
  while (text === undefined && queue.length > 0) {
    const entry = queue.shift();
    if (entry) text = readSafely(entry);
  }
  writing = text !== undefined;
  if (text === undefined) return;
  for (const listener of listeners) listener(text);
  setTimeout(writeNext, gapMs);
};

/** Calls `listener` with each text as it is written. */
export const listenToAnnouncements = (listener: (text: string) => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Queues a text that is built only when its turn comes; nothing is said if it then gives undefined.
 * Waiting texts of earlier actions are dropped, and of this action's only the first is kept, so new news waits at most two gaps. */
export const announceWhenDue = (read: () => string | undefined): void => {
  const entry = { read, action: currentAction() };
  const first = queue.find((waiting) => waiting.action === entry.action);
  queue.length = 0;
  if (first) queue.push(first);
  queue.push(entry);
  if (!writing) writeNext();
};

// A field's value is read out once its drag, wheel turn or key run has been still this long.
const settleMs = 600;
type Readout = { before: string | undefined; after: string | undefined; timer?: ReturnType<typeof setTimeout> };
// One readout per control until it is spoken; a later change of the control replaces it but keeps the run's first text.
const waiting = new Map<string, Readout>();
// Counts the times every waiting readout was dropped, so a text already queued can tell it was dropped too.
let drops = 0;
// A text for after the readout, waiting for the control that made the edit to take it in this same task.
let pendingAfter: { text: string } | undefined;

/** Reads out control `key` once it has been still a while, with the text `read` builds when spoken; nothing if that text is the one the run started from. */
export const announceSettled = (key: string, before: string | undefined, read: () => string | undefined): void => {
  const run = waiting.get(key);
  clearTimeout(run?.timer);
  const readout: Readout = { before: run ? run.before : before, after: pendingAfter?.text ?? run?.after };
  pendingAfter = undefined;
  waiting.set(key, readout);
  readout.timer = setTimeout(() => {
    let current = false;
    const dropsBefore = drops;
    announceWhenDue(() => {
      if (waiting.get(key) !== readout) return undefined;
      waiting.delete(key);
      current = true;
      const text = read();
      return text === readout.before ? undefined : text;
    });
    const { after } = readout;
    // Queued in the same task as the readout, so the queue keeps both and says them in this order.
    if (after !== undefined) announceWhenDue(() => (current && drops === dropsBefore ? after : undefined));
  }, settleMs);
};

/** Says `text` once the run of edits has settled, after the readout of the control that made them, or on its own when that control has none; any change that drops waiting readouts before it is said drops it too. */
export const announceAfterReadouts = (key: string, text: string): void => {
  const pending = { text };
  pendingAfter = pending;
  queueMicrotask(() => {
    if (pendingAfter !== pending) return;
    pendingAfter = undefined;
    announceSettled(key, undefined, () => text);
  });
};

/** Drops the readout of control `key` if it is not yet spoken. */
export const dropSettled = (key: string): void => {
  clearTimeout(waiting.get(key)?.timer);
  waiting.delete(key);
};

/** Drops every readout not yet spoken. */
export const cancelSettled = (): void => {
  for (const readout of waiting.values()) clearTimeout(readout.timer);
  waiting.clear();
  drops += 1;
};

/** Says `text` through the page's live region, for changes a screen reader user cannot see happen; with nothing queued it is written at once. It drops the readouts still settling, which would replace it with older news. */
export const announce = (text: string): void => {
  cancelSettled();
  announceWhenDue(() => text);
};

/** Several pieces of news as one text; `parts` must not be empty. */
export const joinSentences = (t: TFunction, parts: readonly string[]): string => parts.reduce((first, second) => t('announce.sentences', { first, second }));

const noticeMs = 5000;
let showNotice: ((text: string) => void) | null = null;

/** Says `text` like `announce` and shows it over the canvas for a moment, for an action that leaves no trace where it was started. */
export const notify = (text: string): void => {
  announce(text);
  showNotice?.(text);
};

/** The text `notify` shows; the live region already speaks it. */
export const Notice = () => {
  const [notice, setNotice] = useState<{ text: string } | null>(null);
  useEffect(() => {
    showNotice = (text) => {
      setNotice({ text });
    };
    return () => {
      showNotice = null;
    };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(setNotice, noticeMs, null);
    return () => {
      clearTimeout(timer);
    };
  }, [notice]);
  return (
    notice && (
      <p className="notice" data-testid="notice" aria-hidden="true">
        {notice.text}
      </p>
    )
  );
};

export const LiveRegion = () => {
  const region = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let frame = 0;
    const stop = listenToAnnouncements((next) => {
      const node = region.current;
      if (!node) return;
      cancelAnimationFrame(frame);
      // Written directly: a React update to '' can render together with the next text, and a text said again then changes nothing.
      node.textContent = '';
      frame = requestAnimationFrame(() => {
        node.textContent = next;
      });
    });
    return () => {
      stop();
      cancelAnimationFrame(frame);
    };
  }, []);
  return <span ref={region} className="visually-hidden" role="status" data-testid="announcement" />;
};
