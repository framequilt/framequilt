export type Mark = '*' | '_';
export type Edited = { text: string; start: number; end: number };

const wordChar = /[\p{L}\p{N}]/u;

// These follow the rules of the engine's markup parser, which draws what this module reports.
const isEscaped = (text: string, index: number): boolean => {
  let slashes = 0;
  while (text[index - 1 - slashes] === '\\') slashes += 1;
  return slashes % 2 === 1;
};
const isMark = (text: string, index: number, mark: Mark): boolean =>
  text[index] === mark && !isEscaped(text, index) && !(mark === '_' && wordChar.test(text[index - 1] ?? '') && wordChar.test(text[index + 1] ?? ''));
const isSpace = (char: string | undefined): boolean => char === undefined || /\s/.test(char);

const closerAfter = (text: string, from: number, mark: Mark): number => {
  for (let i = from; i < text.length && text[i] !== '\n'; i += 1) if (isMark(text, i, mark) && !isSpace(text[i - 1])) return i;
  return -1;
};

/** The marks the engine draws as typed because nothing closes them on their line; `index` is where each one is in `text`. */
export const unclosedMarks = (text: string): { index: number; mark: Mark }[] => {
  const found: { index: number; mark: Mark }[] = [];
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    const mark = char === '*' || char === '_' ? char : null;
    if (mark && isMark(text, i, mark) && !isSpace(text[i + 1])) {
      const close = closerAfter(text, i + 2, mark);
      if (close !== -1) {
        i = close + 1;
        continue;
      }
      found.push({ index: i, mark });
    }
    i += char === '\\' ? 2 : 1;
  }
  return found;
};

/**
 * Wraps the selection from `start` to `end` in `mark`, or removes the marks when it is already wrapped by them; the result selects the
 * text inside the marks. Spaces at the edges stay outside, and an escape is never split, so the marks always parse.
 */
export const toggleMark = (text: string, start: number, end: number, mark: Mark): Edited => {
  if (start >= 1 && isMark(text, start - 1, mark) && text[end] === mark && !isEscaped(text, end)) {
    return { text: text.slice(0, start - 1) + text.slice(start, end) + text.slice(end + 1), start: start - 1, end: end - 1 };
  }
  if (end - start >= 2 && isMark(text, start, mark) && text[end - 1] === mark && !isEscaped(text, end - 1)) {
    return { text: text.slice(0, start) + text.slice(start + 1, end - 1) + text.slice(end), start, end: end - 2 };
  }
  let from = start;
  let to = end;
  if (from > 0 && from < to && isEscaped(text, from)) from -= 1;
  if (to < text.length && to > from && isEscaped(text, to)) to += 1;
  while (from < to && isSpace(text[from])) from += 1;
  while (to > from && isSpace(text[to - 1])) to -= 1;
  return { text: `${text.slice(0, from)}${mark}${text.slice(from, to)}${mark}${text.slice(to)}`, start: from + 1, end: to + 1 };
};
