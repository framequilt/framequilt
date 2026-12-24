/** The parts of a focused element that decide who owns a key; an `Element` fits this shape. */
export type FocusTarget = { tagName: string; type?: string; isContentEditable?: boolean };

// An input with a missing or unknown type is a text input, and reports type "text".
const textInputTypes = new Set(['', 'text', 'search', 'url', 'tel', 'email', 'password', 'number']);

/** Fields that take typing: the editor leaves their bare keys, clipboard keys and undo to them. */
export const isTextField = (element: FocusTarget | null): boolean =>
  element !== null &&
  (element.isContentEditable === true || element.tagName === 'TEXTAREA' || (element.tagName === 'INPUT' && textInputTypes.has((element.type ?? '').toLowerCase())));

/** Controls that move their own value with the arrow keys, so the arrows do not nudge layers while one has focus. */
export const ownsArrows = (element: FocusTarget | null): boolean =>
  element !== null && (element.tagName === 'SELECT' || (element.tagName === 'INPUT' && ['range', 'radio'].includes((element.type ?? '').toLowerCase())));
