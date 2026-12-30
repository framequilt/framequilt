import { TriangleAlert } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Id, Layer } from '../../shared/model/types';
import type { RenderWarning } from '../engine/render';
import { useEditorState } from '../editor';
import { fontName, isolateName } from '../FontPicker';

type Props = { slideId: Id; warnings: RenderWarning[]; layers: readonly Layer[] };

// CSS px kept clear between the list and its chip, and between the list and the canvas edge or a bar over the canvas.
const gap = 6;

/** Opens the list on the side of the chip with more room inside the canvas, below the rulers and above the toolbars, and caps its height to that room. */
const place = (list: HTMLElement, chip: HTMLElement): void => {
  const canvas = chip.closest('.canvas');
  if (!canvas) return;
  const { scrollTop } = list;
  list.style.left = '';
  // Measured as if no scrollbar took width, or a list once capped would stay too narrow to fit again. Lifting the cap instead
  // would send a scrolled list to its top.
  list.style.scrollbarWidth = 'none';
  const area = canvas.getBoundingClientRect();
  const button = chip.getBoundingClientRect();
  const { width } = list.getBoundingClientRect();
  const left = Math.min(button.left, area.right - gap - width);
  let top = area.top;
  let bottom = area.bottom;
  for (const bar of canvas.querySelectorAll('.ruler, .align-toolbar, .canvas-controls')) {
    const rect = bar.getBoundingClientRect();
    if (rect.right <= left || rect.left >= left + width) continue;
    if (rect.bottom <= button.top) top = Math.max(top, rect.bottom);
    else if (rect.top >= button.bottom) bottom = Math.min(bottom, rect.top);
  }
  const above = button.top - top - 2 * gap;
  const below = bottom - button.bottom - 2 * gap;
  const down = below >= above;
  const room = Math.max(0, down ? below : above);
  list.style.top = down ? `calc(100% + ${String(gap)}px)` : '';
  list.style.bottom = down ? '' : `calc(100% + ${String(gap)}px)`;
  list.style.left = `${String(left - button.left)}px`;
  list.style.maxHeight = `${String(room)}px`;
  list.style.scrollbarWidth = '';
  // The text wraps differently without the scrollbar, which can move the position. An equal value is not written, as that could stop a scroll.
  if (list.scrollTop !== scrollTop) list.scrollTop = scrollTop;
};

export const Warnings = ({ slideId, warnings, layers }: Props) => {
  const { t } = useTranslation();
  const { project } = useEditorState();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const chip = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const root = useRef<HTMLDivElement>(null);

  // The browser keeps the position of a hidden list, and the slides share this one list.
  useLayoutEffect(() => {
    if (open && list.current) list.current.scrollTop = 0;
  }, [open, slideId]);

  // Every render while open: a pan or zoom moves the chip, and the warnings can change.
  useLayoutEffect(() => {
    if (open && list.current && chip.current) place(list.current, chip.current);
  });

  useEffect(() => {
    if (!open) return;
    const replace = (): void => {
      if (list.current && chip.current) place(list.current, chip.current);
    };
    const onPointerDown = (event: PointerEvent): void => {
      if (!(event.target instanceof Node && root.current?.contains(event.target))) setOpen(false);
    };
    // The canvas cancels every wheel to pan or zoom, so the list keeps its own; a zoom gesture over it does nothing.
    const onWheel = (event: WheelEvent): void => {
      event.stopPropagation();
      if (event.ctrlKey || event.metaKey) event.preventDefault();
    };
    const node = list.current;
    window.addEventListener('resize', replace);
    document.addEventListener('pointerdown', onPointerDown, true);
    node?.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('resize', replace);
      document.removeEventListener('pointerdown', onPointerDown, true);
      node?.removeEventListener('wheel', onWheel);
    };
  }, [open]);

  const count = warnings.length;
  return (
    <div
      ref={root}
      className="slide-warnings"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        setOpen(false);
        chip.current?.focus();
      }}
    >
      <button
        ref={chip}
        type="button"
        className="warnings-button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <TriangleAlert size={14} strokeWidth={2} aria-hidden="true" />
        {t('warnings.count', { count })}
      </button>
      {/* A tab stop, so the keys can scroll a list taller than its room. */}
      <ul ref={list} id={listId} className="warnings-list" hidden={!open} tabIndex={0}
        aria-label={t('warnings.list')}
        onKeyDown={(event) => {
          // The arrows scroll the list; the page would take them to nudge the selected layers.
          if (event.key.startsWith('Arrow')) event.stopPropagation();
        }}
      >
        {warnings.map((warning, index) => {
          const layer = layers.find((candidate) => candidate.id === warning.layerId);
          // An id is no name for a person, and an imported font's id is a hash.
          const font = warning.kind === 'missing-font' && layer?.type === 'text' ? fontName(layer.fontId, project.assets, t('font.unnamed')) : null;
          const sentence = (name: string): string => {
            const message =
              warning.kind !== 'missing-font' || layer?.type !== 'text' ? t(`warning.${warning.kind}`) : font === null ? t('warning.missingFontUnnamed') : t('warning.missingFontNamed', { font: name });
            return layer ? t('warnings.onLayer', { warning: message, layer: layer.name }) : message;
          };
          return <li key={`${warning.kind}-${warning.layerId ?? ''}-${String(index)}`}>{font === null ? sentence('') : isolateName(sentence, font)}</li>;
        })}
      </ul>
    </div>
  );
};
