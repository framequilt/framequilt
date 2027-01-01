import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// What measures or sits against the design, which is never mirrored; the bars over the canvas keep clear of the ruler at its left.
const physical = [
  '.strip',
  '.warnings-list',
  '.ruler-x',
  '.ruler-y',
  '.ruler-x > *',
  '.ruler-corner',
  '.ruler-y .ruler-extent',
  '.ruler-y .ruler-tick',
  '.ruler-x .ruler-label',
  '.ruler-y .ruler-label',
  '.canvas-controls',
  '.align-toolbar',
];

const sided = /(?:^|[;{\s])(?:left|right|(?:margin|padding|border)-(?:left|right)[\w-]*|border-(?:top|bottom)-(?:left|right)-radius|float)\s*:|text-align:\s*(?:left|right)/;

const valuesOf = (shorthand: string): string[] => shorthand.match(/(?:calc\((?:[^()]|\([^()]*\))*\)|var\([^()]*\)|[^\s()])+/g) ?? [];

// A shorthand whose right and left differ, such as padding: 0 6px 0 0, or border-radius: 6px 0 0 6px, which starts at the top left corner.
const uneven = (body: string): boolean =>
  [...body.matchAll(/(?:margin|padding|inset):\s*([^;]+)/g)].some(([, value = '']) => {
    const sides = valuesOf(value);
    return sides.length === 4 && sides[1] !== sides[3];
  }) ||
  [...body.matchAll(/border-radius:\s*([^;]+)/g)].some(([, value = '']) =>
    value.split('/').some((part) => {
      const [topLeft, topRight = topLeft, bottomRight = topLeft, bottomLeft = topRight] = valuesOf(part);
      return topLeft !== topRight || bottomRight !== bottomLeft;
    }),
  );

describe('app.css', () => {
  it('names a left or right side only where the design keeps its direction', () => {
    const css = readFileSync(join(import.meta.dirname, '../../../src/renderer/styles/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selector = '', body = '']) => (sided.test(body) || uneven(body) ? [selector.trim()] : []));
    expect(found.filter((selector) => !physical.includes(selector))).toEqual([]);
  });
});
