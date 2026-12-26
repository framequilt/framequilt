import { useEffect, useState } from 'react';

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

/**
 * Queues a text that is built only when its turn comes; nothing is said if it then gives undefined.
 * Waiting texts of earlier actions are dropped, and of this action's only the first is kept, so new news waits at most two gaps.
 */
export const announceWhenDue = (read: () => string | undefined): void => {
  const entry = { read, action: currentAction() };
  const first = queue.find((waiting) => waiting.action === entry.action);
  queue.length = 0;
  if (first) queue.push(first);
  queue.push(entry);
  if (!writing) writeNext();
};

/** Says `text` through the page's live region, for changes a screen reader user cannot see happen; with nothing queued it is written at once. */
export const announce = (text: string): void => {
  announceWhenDue(() => text);
};

export const LiveRegion = () => {
  const [text, setText] = useState('');
  useEffect(() => {
    const listener = (next: string): void => {
      // The same message twice in a row must still be read, so the region empties first.
      setText('');
      requestAnimationFrame(() => {
        setText(next);
      });
    };
    return listenToAnnouncements(listener);
  }, []);
  return (
    <span className="visually-hidden" role="status" data-testid="announcement">
      {text}
    </span>
  );
};
