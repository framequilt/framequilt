export type RunStyle = 'base' | 'highlight' | 'accent';
export type Run = { text: string; style: RunStyle };

const markerStyle: Record<string, RunStyle> = { '*': 'highlight', _: 'accent' };
const wordChar = /[\p{L}\p{N}]/u;

const isSpace = (char: string | undefined): boolean => char === undefined || /\s/.test(char);
const isEscaped = (source: string, index: number): boolean => {
  let slashes = 0;
  while (source[index - 1 - slashes] === '\\') slashes += 1;
  return slashes % 2 === 1;
};
const isMarker = (source: string, index: number): boolean => {
  const char = source[index];
  if (char !== '*' && char !== '_') return false;
  if (isEscaped(source, index)) return false;
  return !(char === '_' && wordChar.test(source[index - 1] ?? '') && wordChar.test(source[index + 1] ?? ''));
};

const findCloser = (source: string, open: number): number => {
  const marker = source[open];
  for (let i = open + 2; i < source.length && source[i] !== '\n'; i += 1) {
    if (source[i] === marker && isMarker(source, i) && !isSpace(source[i - 1])) return i;
  }
  return -1;
};

const unescape = (text: string): string => text.replace(/\\([\\*_])/g, '$1');

export const parseMarkup = (source: string): Run[] => {
  const runs: Run[] = [];
  const push = (text: string, style: RunStyle): void => {
    if (!text) return;
    const last = runs.at(-1);
    if (last?.style === style) last.text += text;
    else runs.push({ text, style });
  };
  let literalStart = 0;
  let i = 0;
  while (i < source.length) {
    const close = isMarker(source, i) && !isSpace(source[i + 1]) ? findCloser(source, i) : -1;
    if (close === -1) {
      i += source[i] === '\\' ? 2 : 1;
      continue;
    }
    push(unescape(source.slice(literalStart, i)), 'base');
    push(unescape(source.slice(i + 1, close)), markerStyle[source[i] ?? ''] ?? 'base');
    i = close + 1;
    literalStart = i;
  }
  push(unescape(source.slice(literalStart)), 'base');
  return runs;
};

const escape = (text: string): string => text.replace(/[\\*_]/g, '\\$&');
const wrapper: Record<RunStyle, string> = { base: '', highlight: '*', accent: '_' };

export const serializeMarkup = (runs: readonly Run[]): string =>
  runs.map(({ text, style }) => wrapper[style] + escape(text) + wrapper[style]).join('');
