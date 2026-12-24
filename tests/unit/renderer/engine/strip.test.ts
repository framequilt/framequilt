import { describe, expect, it } from 'vitest';
import { panoramaStrip, visitingLayers } from '../../../../src/renderer/engine/strip';
import type { Background, Layer, Project, Slide } from '../../../../src/shared/model/types';

const base = { rotation: 0, opacity: 1, locked: false, hidden: false };
const shape = (id: string, x: number, extra: Partial<Layer> = {}): Layer =>
  ({ ...base, id, name: id, x, y: 100, w: 200, h: 200, type: 'shape', kind: 'rect', fill: '#FFFFFF', ...extra }) as Layer;
const panorama = (panoramaId: string): Background => ({ type: 'panorama', panoramaId });
const slide = (id: string, groupId: string, background: Background, layers: Layer[] = []): Slide => ({ id, groupId, name: id, background, layers });

const project = (slides: Slide[]): Project => ({
  id: 'p',
  name: 'p',
  schemaVersion: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  locales: [{ code: 'en', label: 'English', dir: 'ltr', isDefault: true }],
  sizeGroups: [
    { id: 'phone', label: 'Phone', designSpace: { width: 1000, height: 2000 }, targetSizeIds: [] },
    { id: 'tablet', label: 'Tablet', designSpace: { width: 1500, height: 2000 }, targetSizeIds: [] },
  ],
  slides,
  panoramas: [],
  assets: [],
  settings: { format: 'png', namingTemplate: '{index}' },
});

const solid: Background = { type: 'solid', colour: '#000000' };
const area = { x: 0, y: 0, width: 1000, height: 2000 };

describe('panoramaStrip', () => {
  const slides = [
    slide('a', 'phone', panorama('sea')),
    slide('b', 'tablet', panorama('sea')),
    slide('c', 'phone', solid),
    slide('d', 'phone', panorama('sky')),
    slide('e', 'phone', panorama('sea')),
  ];

  it.each([
    ['a', { index: 0, count: 2 }],
    ['e', { index: 1, count: 2 }],
    ['b', { index: 0, count: 1 }],
    ['d', { index: 0, count: 1 }],
  ])('places slide %s among the slides of its size group that share its panorama', (id, expected) => {
    const target = slides.find((candidate) => candidate.id === id);
    if (!target || target.background.type !== 'panorama') throw new Error('bad case');
    const { index, slides: strip } = panoramaStrip(project(slides), target, target.background.panoramaId);
    expect({ index, count: strip.length }).toEqual(expected);
  });
});

describe('visitingLayers', () => {
  it('shifts a spanned layer by whole design widths from its home slide, in slide then layer order', () => {
    const slides = [
      slide('a', 'phone', solid, [shape('a1', 900, { spanSlides: true }), shape('a2', 950, { spanSlides: true })]),
      slide('b', 'phone', solid, [shape('b1', 100)]),
      slide('c', 'phone', solid, [shape('c1', -150, { spanSlides: true })]),
    ];
    const visitors = visitingLayers(project(slides), slides[1] as Slide, area);
    expect(visitors.map(({ layer, offset }) => [layer.id, offset])).toEqual([
      ['a1', -1000],
      ['a2', -1000],
      ['c1', 1000],
    ]);
  });

  it('shifts by the visible slide width when the content is letterboxed sideways, so neighbours still meet', () => {
    const slides = [slide('a', 'phone', solid, [shape('a1', 1000, { spanSlides: true })]), slide('b', 'phone', solid)];
    const wide = { x: -100, y: 0, width: 1200, height: 2000 };
    expect(visitingLayers(project(slides), slides[1] as Slide, wide).map(({ offset }) => offset)).toEqual([-1200]);
  });

  it('skips a layer whose rotated bounds do not reach the slide', () => {
    const slides = [slide('a', 'phone', solid, [shape('near', 900, { spanSlides: true }), shape('far', 100, { spanSlides: true }), shape('turned', 780, { spanSlides: true, rotation: 45 })]), slide('b', 'phone', solid)];
    expect(visitingLayers(project(slides), slides[1] as Slide, area).map(({ layer }) => layer.id)).toEqual(['near', 'turned']);
  });

  it('keeps a layer whose box stops short of the slide but whose shadow reaches it', () => {
    const shadow = { colour: '#000000', blur: 30, offsetX: 0, offsetY: 16 };
    const slides = [slide('a', 'phone', solid, [shape('shadowed', 780, { spanSlides: true, w: 200, shadow })]), slide('b', 'phone', solid)];
    expect(visitingLayers(project(slides), slides[1] as Slide, area).map(({ layer }) => layer.id)).toEqual(['shadowed']);
  });

  it('ignores layers of other size groups, hidden layers and children of groups', () => {
    const group = { ...base, id: 'g', name: 'g', x: 900, y: 0, w: 300, h: 300, type: 'group', children: ['child'], spanSlides: true } as Layer;
    const slides = [
      slide('a', 'tablet', solid, [shape('other-group', 1400, { spanSlides: true })]),
      slide('b', 'phone', solid, [shape('hidden', 900, { spanSlides: true, hidden: true }), shape('child', 950, { spanSlides: true }), group]),
      slide('c', 'phone', solid),
    ];
    const visitors = visitingLayers(project(slides), slides[2] as Slide, area);
    expect(visitors.map(({ layer, layers }) => [layer.id, layers === slides[1]?.layers])).toEqual([['g', true]]);
  });
});
