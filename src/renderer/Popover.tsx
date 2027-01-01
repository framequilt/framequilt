import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { leftFrom, startEdge } from './direction';
import { spendHeldKey } from './focus-after-removal';

type PopoverProps = {
  /** The button that opened the popover; it is placed against it and gets focus back. */
  anchor: RefObject<HTMLElement | null>;
  label: string;
  className: string;
  /** `cancelled` is true for Escape, which drops typed text; any other way of closing keeps it. */
  onClose: (cancelled: boolean) => void;
  children: ReactNode;
};

// CSS px kept clear between the popover and the window edge, and between it and its button.
const edgeGap = 8;
const anchorGap = 6;

const focusable = 'input:not([disabled]), button:not([disabled]):not([tabindex="-1"]), [tabindex="0"]';
// An unchecked radio is not a tab stop: Tab reaches its group through the checked one.
const tabStops = (node: HTMLElement): HTMLElement[] =>
  [...node.querySelectorAll<HTMLElement>(focusable)].filter((stop) => !(stop instanceof HTMLInputElement && stop.type === 'radio' && !stop.checked) && stop.getClientRects().length > 0);

/** A non-modal panel under its button, or above it when there is more room there, kept inside the window. Focus moves in on open;
 * Escape, Tab past either end, a press outside or focus leaving closes it, and focus returns to the button. */
export const Popover = ({ anchor, label, className, onClose, children }: PopoverProps) => {
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    node.showPopover();
    const place = (): void => {
      const button = anchor.current?.getBoundingClientRect();
      if (!button) return;
      node.style.maxHeight = '';
      const { width, height } = node.getBoundingClientRect();
      const below = window.innerHeight - button.bottom - anchorGap - edgeGap;
      const above = button.top - anchorGap - edgeGap;
      const down = height <= below || below >= above;
      const room = down ? below : above;
      node.style.maxHeight = height > room ? `${String(room)}px` : '';
      // Above the button the bottom edge is pinned, so the popover stays against it when its content shrinks.
      node.style.top = down ? `${String(button.bottom + anchorGap)}px` : '';
      node.style.bottom = down ? '' : `${String(window.innerHeight - button.top + anchorGap)}px`;
      node.style.left = `${String(Math.max(edgeGap, Math.min(leftFrom(startEdge(button), width), window.innerWidth - width - edgeGap)))}px`;
    };
    place();
    // The key that opened the popover must not press what gets the focus while it is still held.
    spendHeldKey();
    node.querySelector<HTMLElement>(focusable)?.focus();
    // The button moves when the panel under it scrolls; scrolls inside the popover leave the button where it is.
    const onScroll = (event: Event): void => {
      if (!(event.target instanceof Node && node.contains(event.target))) place();
    };
    window.addEventListener('resize', place);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [anchor]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target instanceof Node ? event.target : null;
      // A press on the button is left to its own click, which closes the popover.
      if (target && !box.current?.contains(target) && !anchor.current?.contains(target)) closeRef.current(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      // Focus was inside and went with the popover, so it returns to the button rather than the page.
      if (document.activeElement === null || document.activeElement === document.body) {
        anchor.current?.focus();
        // A button that became disabled, as when its layer was locked, cannot take focus; the panel holding it does.
        if (document.activeElement === document.body) anchor.current?.closest<HTMLElement>('[tabindex]')?.focus();
      }
    };
  }, [anchor]);

  return (
    <div
      ref={box}
      className={`popover ${className}`}
      // The top layer: a sticky bar is a stacking context, and in it no z-index would lift the popover over the canvas.
      popover="manual"
      role="dialog"
      aria-label={label}
      // Focusable but not a tab stop, so a press on empty space keeps focus, and Escape, inside.
      tabIndex={-1}
      onKeyDown={(event) => {
        const stops = event.key === 'Tab' ? tabStops(event.currentTarget) : [];
        const edge = event.shiftKey ? stops[0] : stops.at(-1);
        const leaving = event.key === 'Tab' && (edge === undefined || event.target === edge || (event.shiftKey && event.target === event.currentTarget));
        if (event.key === 'Escape' || leaving) {
          event.preventDefault();
          event.stopPropagation();
          closeRef.current(event.key === 'Escape');
          anchor.current?.focus();
          return;
        }
        // Editor shortcuts with a modifier, such as undo, still work here; bare keys must not move or delete the selected layers.
        if (!event.metaKey && !event.ctrlKey) event.stopPropagation();
      }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && !event.currentTarget.contains(next) && !anchor.current?.contains(next)) closeRef.current(false);
      }}
    >
      {children}
    </div>
  );
};
