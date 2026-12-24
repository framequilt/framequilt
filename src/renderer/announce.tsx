import { useEffect, useState } from 'react';

const listeners = new Set<(text: string) => void>();

/** Says `text` through the page's live region, for changes a screen reader user cannot see happen. */
export const announce = (text: string): void => {
  for (const listener of listeners) listener(text);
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
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return (
    <span className="visually-hidden" role="status" data-testid="announcement">
      {text}
    </span>
  );
};
