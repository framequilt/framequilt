import { describe, expect, it } from 'vitest';
import { parseMarkup, serializeMarkup, type Run } from '../../../../src/renderer/engine/markup';

const base = (text: string): Run => ({ text, style: 'base' });
const highlight = (text: string): Run => ({ text, style: 'highlight' });
const accent = (text: string): Run => ({ text, style: 'accent' });

const cases: [string, string, Run[]][] = [
  ['plain text', 'Plan your week', [base('Plan your week')]],
  ['a highlight', 'Plan *your* week', [base('Plan '), highlight('your'), base(' week')]],
  ['an accent', '_Fast_ notes', [accent('Fast'), base(' notes')]],
  ['both styles in one line', '*Save* time, _every_ day', [highlight('Save'), base(' time, '), accent('every'), base(' day')]],
  ['escaped markers', String.raw`5 \* 3 \_ 2 \\ 1`, [base(String.raw`5 * 3 _ 2 \ 1`)]],
  ['an escape inside a span', String.raw`*a\*b*`, [highlight('a*b')]],
  ['a backslash before another character', String.raw`C:\dir`, [base(String.raw`C:\dir`)]],
  ['an unclosed highlight', '*open text', [base('*open text')]],
  ['an unclosed accent', 'one _two', [base('one _two')]],
  ['an opener followed by a space', '* not* bold', [base('* not* bold')]],
  ['a closer preceded by a space', '*not *', [base('*not *')]],
  ['a closer preceded by a space then a valid one', '*a *b*', [highlight('a *b')]],
  ['snake_case', 'call snake_case_name now', [base('call snake_case_name now')]],
  ['an underscore between digits', '1_000_000', [base('1_000_000')]],
  ['an accent next to punctuation', '(_yes_)', [base('('), accent('yes'), base(')')]],
  ['a nested attempt', '*bold _inner_ bold*', [highlight('bold _inner_ bold')]],
  ['a span across a line break', '*one\ntwo*', [base('*one\ntwo*')]],
  ['a line break between spans', '*one*\n_two_', [highlight('one'), base('\n'), accent('two')]],
  ['an empty string', '', []],
  ['only markers', '**__', [base('**__')]],
  ['a marker inside a span of another marker', '*_*', [highlight('_')]],
  ['a trailing backslash', 'end\\', [base('end\\')]],
  ['adjacent spans of one style', '*a**b*', [highlight('ab')]],
];

describe('parseMarkup', () => {
  it.each(cases)('reads %s', (_name, source, runs) => {
    expect(parseMarkup(source)).toEqual(runs);
  });
});

describe('serializeMarkup', () => {
  it.each(cases)('round-trips %s', (_name, source) => {
    const runs = parseMarkup(source);
    expect(parseMarkup(serializeMarkup(runs))).toEqual(runs);
  });

  it('round-trips every string of up to five characters from the marker alphabet', () => {
    const alphabet = ['a', ' ', '*', '_', '\\', '\n'];
    let sources = [''];
    for (let length = 1; length <= 5; length += 1) {
      sources = sources.flatMap((prefix) => (prefix.length === length - 1 ? alphabet.map((c) => prefix + c) : []));
      for (const source of sources) {
        const runs = parseMarkup(source);
        expect(parseMarkup(serializeMarkup(runs)), JSON.stringify(source)).toEqual(runs);
      }
    }
  });

  it('reads each character a bounded number of times when many markers stay unclosed', () => {
    const source = '*a _b '.repeat(4000);
    let reads = 0;
    const counted = new Proxy(Object(source) as object, {
      get: (target, key) => {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1;
        const value: unknown = Reflect.get(target, key);
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(source) : value;
      },
    }) as unknown as string;
    expect(parseMarkup(counted)).toEqual([base(source)]);
    expect(reads).toBeLessThan(source.length * 20);
  });

  it('writes spans with their markers and escapes literal markers', () => {
    expect(serializeMarkup([base('a*b '), highlight('c_d'), base(' '), accent('e\\')])).toBe(String.raw`a\*b *c\_d* _e\\_`);
  });
});
