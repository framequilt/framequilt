import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

type Props = {
  /** Viewport CSS px of the popover's top left corner. */
  at: { x: number; y: number };
  name: string;
  notes: string;
  /** The edited notes, or null when the edit was dropped with Escape. */
  onClose: (notes: string | null) => void;
};

const edgeGap = 8;

export const NotesPopover = ({ at, name, notes, onClose }: Props) => {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [place, setPlace] = useState(at);
  const closed = useRef(false);
  const close = (value: string | null): void => {
    if (closed.current) return;
    closed.current = true;
    onClose(value);
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const { width, height } = node.getBoundingClientRect();
    setPlace({ x: Math.max(edgeGap, Math.min(at.x, window.innerWidth - width - edgeGap)), y: Math.max(edgeGap, Math.min(at.y, window.innerHeight - height - edgeGap)) });
    field.current?.focus();
  }, [at]);

  useLayoutEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      if (!box.current?.contains(event.target as Node)) closeRef.current(field.current?.value ?? null);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, []);

  return (
    <div
      ref={box}
      className="notes-popover"
      role="dialog"
      aria-label={t('notes.title', { name })}
      style={{ left: place.x, top: place.y }}
      onKeyDown={(event) => {
        // The canvas must not act on keys typed into the notes.
        event.stopPropagation();
        if (event.key === 'Escape') close(null);
      }}
    >
      <label className="field-label" htmlFor="slide-notes">
        {t('notes.title', { name })}
      </label>
      <textarea id="slide-notes" ref={field} className="notes-input" defaultValue={notes} maxLength={20_000} rows={5} />
      <div className="notes-actions">
        <button
          type="button"
          className="action-button"
          onClick={() => {
            close(field.current?.value ?? '');
          }}
        >
          {t('notes.done')}
        </button>
      </div>
    </div>
  );
};
