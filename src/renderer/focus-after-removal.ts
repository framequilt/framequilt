import { flushSync } from 'react-dom';
import { ownsArrows } from './text-field';

const listItem = '[role="treeitem"], [role="option"], .stop-handle, .glow-dot, .background-image';
const canvasKeys = new Set(['Delete', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

// The last key pressed, and the one that already moved the focus: its repeats must not act on the new target. A new press always comes
// before new repeats, so neither needs a keyup, which another window can take.
let down: string | null = null;
let spent: string | null = null;
window.addEventListener(
  'keydown',
  (event) => {
    if (!event.repeat) {
      down = event.code;
      if (event.code === spent) spent = null;
    } else if (event.code === spent && !event.metaKey && !event.ctrlKey) {
      // With Cmd or Ctrl the key is the editor's own shortcut, such as undo, and does not act on the target.
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },
  true,
);

/** Keeps the key that is down from acting again until it is let go; for a focus move in answer to a key. */
export const spendHeldKey = (): void => {
  spent = down;
};

const isLost = (): boolean => document.activeElement === null || document.activeElement === document.body || document.activeElement.matches(':disabled');

let stopHold: (() => void) | null = null;

/** Gives Delete and the arrows back to the canvas; for when the user selects something else, which those keys then mean. */
export const endCanvasHold = (): void => {
  stopHold?.();
};

// The user still aims these keys at the thing that is gone; until the focus moves on, they must not delete or nudge the selected layers.
const holdCanvasKeys = (home: HTMLElement): void => {
  endCanvasHold();
  const hold = (event: KeyboardEvent): void => {
    // The arrows move between radio choices and never reach the canvas from there.
    if (ownsArrows(home) && event.key.startsWith('Arrow')) return;
    if (event.target === home && canvasKeys.has(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey) event.preventDefault();
  };
  const release = (): void => {
    // A window that loses the focus blurs its element too, but leaves it the active one.
    if (document.activeElement !== home) stopHold?.();
  };
  home.addEventListener('keydown', hold);
  home.addEventListener('blur', release);
  stopHold = () => {
    home.removeEventListener('keydown', hold);
    home.removeEventListener('blur', release);
    stopHold = null;
  };
};

/**
 * Notes where the focus is, before a change is drawn. The function it returns, called once the change is drawn, focuses what takes the
 * place of the list item `item`: the next item left in its list, else the previous one, else the control its section marks with
 * `data-focus-home` (or, if that went too, the one whose id the mark names), else the section. Without `item` it acts only if the
 * focused element is lost. Its popover takes the focus if still open; else its item, or the one named by `data-focus-item` around it, is
 * followed the same way; any other control leaves the focus to its section, never to another control.
 */
export const followFocus = (item?: HTMLElement | null): (() => void) => {
  const active = document.activeElement;
  const from = item ?? active?.closest(listItem) ?? document.getElementById(active?.closest<HTMLElement>('[data-focus-item]')?.dataset['focusItem'] ?? '');
  const origin = from ?? active;
  const popover = active?.closest<HTMLElement>('.popover');
  const section = origin?.closest<HTMLElement>('.section-body, .inspector');
  const add = from && section?.querySelector<HTMLElement>('[data-focus-home]');
  const siblings = [...(from?.parentElement?.children ?? [])];
  const at = from ? siblings.indexOf(from) : -1;
  return () => {
    if (!section || (!item && !isLost())) return;
    spendHeldKey();
    if (popover?.isConnected) {
      popover.focus();
      return;
    }
    // An item drawn by its index keeps its element when it goes: the element then shows the next item.
    const left = from && [from, ...siblings.slice(at + 1), ...siblings.slice(0, at).reverse()].find((node) => node.isConnected);
    if (left instanceof HTMLElement) {
      // A plain list item holds its buttons and takes no focus itself.
      (left.matches('li:not([tabindex])') ? (left.querySelector('button') ?? left) : left).focus();
      return;
    }
    const home = (add?.isConnected ? add : document.getElementById(add?.dataset['focusHome'] ?? '')) ?? section;
    home.focus();
    holdCanvasKeys(home);
  };
};

/** Runs `remove`, draws it at once and moves the focus as `followFocus` says. Edits of the project need it only to name their `item`. */
export const focusAfterRemoval = (remove: () => void, item?: HTMLElement | null): void => {
  const follow = followFocus(item);
  flushSync(remove);
  follow();
};
