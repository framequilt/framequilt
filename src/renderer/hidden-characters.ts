/** The text without control, format, private-use and unassigned characters and halves of surrogate pairs, which show nothing or reorder the text around them; those in `kept` stay. */
export const removeHidden = (text: string, kept = ''): string => text.replace(/\p{C}/gu, (character) => (kept.includes(character) ? character : ''));
