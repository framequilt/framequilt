import { describe, expect, it } from 'vitest';
import { overflowIds, textLabel, textOrderAfterMove, textRows } from '../../../src/renderer/text-list';
import type { TextLayer } from '../../../src/shared/model/types';
import { shape } from './state/fixtures';

const text = (id: string, content: Record<string, string> = { en: id }): TextLayer => ({
  id,
  name: `Name ${id}`,
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  rotation: 0,
  opacity: 1,
  locked: false,
  hidden: false,
  type: 'text',
  content,
  fontId: 'inter',
  weight: 700,
  size: 96,
  lineHeight: 1.15,
  letterSpacing: 0,
  align: 'center',
  colours: { base: '#000000', highlight: '#000000', accent: '#000000' },
  autoFit: true,
});

describe('textRows', () => {
  it('lists only the text layers, top layer first, as one flat level', () => {
    const rows = textRows([text('a'), shape('s'), text('b'), text('c')]);
    expect(rows.map((row) => [row.layer.id, row.depth, row.posInSet, row.setSize])).toEqual([
      ['c', 0, 1, 3],
      ['b', 0, 2, 3],
      ['a', 0, 3, 3],
    ]);
  });
});

describe('textLabel', () => {
  it('shows the first line of the wording as drawn, without marks', () => {
    expect(textLabel(text('a', { en: '*Plan* your _week_\nevery day' }), 'en')).toBe('Plan your week');
  });

  it.each([
    ['empty wording', { en: '' }],
    ['wording of spaces only', { en: '  \n ' }],
    ['no wording in the locale', { fr: 'Bonjour' }],
  ])('falls back to the layer name for %s', (_name, content) => {
    expect(textLabel(text('a', content), 'en')).toBe('Name a');
  });
});

describe('textOrderAfterMove', () => {
  // The list shows c, b, a from the top; slide order is bottom first.
  const list = ['c', 'b', 'a'];

  it.each<[string, string, number, string[]]>([
    ['moves the top row to the bottom', 'c', 2, ['c', 'a', 'b']],
    ['moves the bottom row to the top', 'a', 0, ['b', 'c', 'a']],
    ['moves a row down one place', 'b', 2, ['b', 'a', 'c']],
  ])('%s and gives the new order bottom first', (_name, id, to, expected) => {
    expect(textOrderAfterMove(list, id, to)).toEqual(expected);
  });

  it('gives null when the row stays where it is', () => {
    expect(textOrderAfterMove(list, 'b', 1)).toBeNull();
  });

  it('gives null for an id the list does not have', () => {
    expect(textOrderAfterMove(list, 'x', 0)).toBeNull();
  });
});

describe('overflowIds', () => {
  it('lists the layers whose text does not fit, once each', () => {
    const warnings = [
      { kind: 'text-overflow', layerId: 'a' },
      { kind: 'missing-font', layerId: 'b' },
      { kind: 'text-overflow', layerId: 'a' },
      { kind: 'text-overflow', layerId: 'c' },
      { kind: 'missing-asset' },
    ] as const;
    expect([...overflowIds(warnings)]).toEqual(['a', 'c']);
  });
});
