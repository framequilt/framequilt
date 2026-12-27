/** Props of a button that can do nothing now: it stays focusable, because a `disabled` button drops the focus it has to the page. */
export const unavailableWhen = (unavailable: boolean, onClick: () => void) => ({ 'aria-disabled': unavailable, onClick: unavailable ? undefined : onClick });
