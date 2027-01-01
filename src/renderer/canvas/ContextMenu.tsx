import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { leftFrom } from '../direction';

/** `checked` makes the item one of a set of radio choices; `reason` says why it is disabled. */
export type MenuItem = { id: string; label: string; disabled?: boolean; separatorBefore?: boolean; checked?: boolean; reason?: string };

type Props = {
  label: string;
  /** Viewport CSS px where the menu opens; it is moved inside the window if it would overflow. */
  at: { x: number; y: number };
  items: MenuItem[];
  onSelect: (id: string) => void;
  onClose: () => void;
};

const edgeGap = 8;

export const ContextMenu = ({ label, at, items, onSelect, onClose }: Props) => {
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(at);

  useLayoutEffect(() => {
    const node = menu.current;
    if (!node) return;
    const { width, height } = node.getBoundingClientRect();
    setPlace({
      x: Math.max(edgeGap, Math.min(leftFrom(at.x, width), window.innerWidth - width - edgeGap)),
      y: Math.max(edgeGap, Math.min(at.y, window.innerHeight - height - edgeGap)),
    });
    const first =
      node.querySelector<HTMLElement>('[aria-checked="true"]:not([aria-disabled="true"])') ??
      node.querySelector<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])');
    first?.focus();
  }, [at]);

  useLayoutEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      if (!menu.current?.contains(event.target as Node)) onClose();
    };
    const onBlur = (): void => {
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [onClose]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const entries = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    const index = entries.indexOf(document.activeElement as HTMLElement);
    const focus = (next: number): void => {
      entries[(next + entries.length) % entries.length]?.focus();
    };
    // The canvas must not also act on the keys the menu uses.
    event.stopPropagation();
    switch (event.key) {
      case 'ArrowDown':
        focus(index + 1);
        break;
      case 'ArrowUp':
        focus(index - 1);
        break;
      case 'Home':
        focus(0);
        break;
      case 'End':
        focus(entries.length - 1);
        break;
      case 'Escape':
      case 'Tab':
        onClose();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  return (
    <div ref={menu} className="context-menu" role="menu" aria-label={label} style={{ left: place.x, top: place.y }} onKeyDown={onKeyDown}>
      {items.map((item) => (
        <div key={item.id} role="none" className={item.separatorBefore ? 'menu-group-start' : undefined}>
          <button
            type="button"
            role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
            tabIndex={-1}
            className="menu-item"
            aria-disabled={item.disabled === true}
            aria-checked={item.checked}
            title={item.reason}
            onClick={() => {
              if (item.disabled) return;
              onSelect(item.id);
            }}
          >
            {item.label}
          </button>
        </div>
      ))}
    </div>
  );
};
