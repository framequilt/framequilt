import { describe, expect, it } from 'vitest';
import { copyName, dropSlot, reorderMoves, reorderedSlides } from '../../../src/renderer/slide-order';

describe('dropSlot', () => {
  const boxes = [0, 120, 240].map((x) => ({ x, width: 100 }));
  it.each([
    [-20, 0],
    [40, 0],
    [60, 1],
    [175, 2],
    [400, 3],
  ])('puts a drop at x %s in slot %s', (x, slot) => {
    expect(dropSlot(x, boxes)).toBe(slot);
  });
});

describe('reorderedSlides', () => {
  // Two size groups interleaved: p slides are phone, t slides tablet.
  const all = ['p1', 't1', 'p2', 'p3', 't2', 'p4'];
  const phone = ['p1', 'p2', 'p3', 'p4'];
  it.each<[string, string[], number, string[]]>([
    ['one slide to the front', ['p3'], 0, ['p3', 't1', 'p1', 'p2', 't2', 'p4']],
    ['one slide to the end', ['p1'], 4, ['p2', 't1', 'p3', 'p4', 't2', 'p1']],
    ['two slides together, keeping their order', ['p4', 'p1'], 2, ['p2', 't1', 'p1', 'p4', 't2', 'p3']],
    ['a slide to where it already is', ['p2'], 1, all],
  ])('moves %s', (_name, moving, slot, expected) => {
    expect(reorderedSlides(all, phone, moving, slot)).toEqual(expected);
  });
});

describe('reorderMoves', () => {
  const replay = (from: string[], moves: { id: string; index: number }[]): string[] =>
    moves.reduce((order, move) => {
      const rest = order.filter((id) => id !== move.id);
      return [...rest.slice(0, move.index), move.id, ...rest.slice(move.index)];
    }, from);

  it.each([
    [['a', 'b', 'c', 'd'], ['c', 'a', 'b', 'd']],
    [['a', 'b', 'c', 'd'], ['d', 'c', 'b', 'a']],
    [['a', 'b'], ['a', 'b']],
  ])('turns %j into %j by single moves', (from, to) => {
    const moves = reorderMoves(from, to);
    expect(replay(from, moves)).toEqual(to);
    if (from.join() === to.join()) expect(moves).toEqual([]);
  });
});

describe('copyName', () => {
  const format = (name: string, number: number) => (number === 1 ? `${name} copy` : `${name} copy ${String(number)}`);
  it.each<[string, string[], string]>([
    ['the first copy', ['Slide 1'], 'Slide 1 copy'],
    ['a further copy', ['Slide 1', 'Slide 1 copy'], 'Slide 1 copy 2'],
    ['the lowest free number', ['Slide 1', 'Slide 1 copy', 'Slide 1 copy 2', 'Slide 1 copy 4'], 'Slide 1 copy 3'],
  ])('names %s', (_case, taken, expected) => {
    expect(copyName('Slide 1', taken, format, 200)).toBe(expected);
  });

  it('shortens a long source name so the copy stays within the limit', () => {
    const long = 'x'.repeat(200);
    expect(copyName(long, [long], format, 200)).toBe(`${'x'.repeat(195)} copy`);
  });
});
