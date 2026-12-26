import { describe, expect, it } from 'vitest';
import { parseMarkup } from '../../../src/renderer/engine/markup';
import { toggleMark, unclosedMarks } from '../../../src/renderer/markup-edit';

// The text with the selection shown as [ and ].
const show = ({ text, start, end }: { text: string; start: number; end: number }): string => `${text.slice(0, start)}[${text.slice(start, end)}]${text.slice(end)}`;
const select = (marked: string): { text: string; start: number; end: number } => {
  const start = marked.indexOf('[');
  const end = marked.indexOf(']') - 1;
  return { text: marked.replace('[', '').replace(']', ''), start, end };
};
const toggle = (marked: string, mark: '*' | '_'): string => {
  const { text, start, end } = select(marked);
  return show(toggleMark(text, start, end, mark));
};

describe('toggleMark', () => {
  it.each<[string, string, '*' | '_', string]>([
    ['wraps a selected word as highlight', 'Plan [your] week', '*', 'Plan *[your]* week'],
    ['wraps a selected word as accent', 'Plan [your] week', '_', 'Plan _[your]_ week'],
    ['removes marks around the selection', 'Plan *[your]* week', '*', 'Plan [your] week'],
    ['removes marks that start the text', '*[Go]* now', '*', '[Go] now'],
    ['removes marks the selection includes', 'Plan [*your*] week', '*', 'Plan [your] week'],
    ['keeps marks of the other kind', 'Plan _[your]_ week', '*', 'Plan _*[your]*_ week'],
    ['leaves spaces at the edges outside the marks', 'Plan[ your ]week', '*', 'Plan *[your]* week'],
    ['takes in the backslash of an escape the selection starts inside', 'a \\[*b] c', '_', 'a _[\\*b]_ c'],
    ['takes in the character a trailing backslash escapes', 'a [b\\]* c', '_', 'a _[b\\*]_ c'],
    ['keeps an escaped backslash at the end inside the marks', 'a [b\\\\] c', '*', 'a *[b\\\\]* c'],
    ['does not remove an escaped mark before the selection', 'a \\*[b]* c', '*', 'a \\**[b]** c'],
    ['puts an empty pair at the caret', 'Plan []week', '*', 'Plan *[]*week'],
  ])('%s', (_name, before, mark, after) => {
    expect(toggle(before, mark)).toBe(after);
  });

  it('gives text the parser draws with the selection styled', () => {
    const { text } = toggleMark('Plan your week', 5, 9, '*');
    expect(parseMarkup(text)).toEqual([
      { text: 'Plan ', style: 'base' },
      { text: 'your', style: 'highlight' },
      { text: ' week', style: 'base' },
    ]);
  });
});

describe('unclosedMarks', () => {
  it.each<[string, string, { index: number; mark: '*' | '_' }[]]>([
    ['nothing for closed marks', '*Save* _time_', []],
    ['an opening highlight without its end', 'Save *time', [{ index: 5, mark: '*' }]],
    ['an opening accent without its end', '_Save time', [{ index: 0, mark: '_' }]],
    ['nothing for escapes', '5 \\* 3 \\_ 2', []],
    ['nothing for an underscore inside a word', 'snake_case', []],
    ['nothing for a star followed by a space', 'a * b', []],
    ['a mark whose end is on the next line', '*one\ntwo*', [{ index: 0, mark: '*' }]],
    ['nothing for a mark inside a span of the other kind', '*bold _inner_ bold*', []],
  ])('reports %s', (_name, text, expected) => {
    expect(unclosedMarks(text)).toEqual(expected);
  });

  it('reports only marks the parser draws as typed', () => {
    const text = 'Get *more _done';
    for (const { index } of unclosedMarks(text)) {
      expect(parseMarkup(text).map((run) => run.text).join('')).toContain(text.slice(index));
    }
  });
});
