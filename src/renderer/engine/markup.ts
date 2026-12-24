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

// For each index, the first valid closer at or after it on the same line, per marker; one backward pass keeps parsing linear.
const closers = (source: string): Record<string, Int32Array> => {
  const next = { '*': new Int32Array(source.length + 1).fill(-1), _: new Int32Array(source.length + 1).fill(-1) };
  for (let i = source.length - 1; i >= 0; i -= 1) {
    const char = source[i];
    for (const marker of ['*', '_'] as const) {
      const isCloser = char === marker && isMarker(source, i) && !isSpace(source[i - 1]);
      next[marker][i] = char === '\n' ? -1 : isCloser ? i : (next[marker][i + 1] ?? -1);
    }
  }
  return next;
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
  const next = closers(source);
  let literalStart = 0;
  let i = 0;
  while (i < source.length) {
    const opens = isMarker(source, i) && !isSpace(source[i + 1]);
    const close = opens ? (next[source[i] ?? '']?.[i + 2] ?? -1) : -1;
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
