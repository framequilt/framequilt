import { describe, expect, it } from 'vitest';
import { placeholderColour, slidesToRender } from '../../../../src/renderer/canvas/dirty';
import type { Project, Slide } from '../../../../src/shared/model/types';
import { projectWith, shape } from '../state/fixtures';

const base = (): Project => projectWith([shape('a')], [shape('b')], [shape('c')]);
const groupOf = (project: Project): string => project.sizeGroups[0]?.id ?? '';
const editSlide = (project: Project, index: number, change: (slide: Slide) => Slide): Project => ({
  ...project,
  slides: project.slides.map((slide, i) => (i === index ? change(slide) : slide)),
});
const recolour = (slide: Slide): Slide => ({ ...slide, background: { type: 'solid', colour: '#123456' } });

const withPanorama = (): Project => {
  const project = base();
  return {
    ...project,
    panoramas: [{ id: 'pano', background: { type: 'solid', colour: '#336699' } }],
    slides: project.slides.map((slide, i) => (i < 2 ? { ...slide, background: { type: 'panorama', panoramaId: 'pano' } } : slide)),
  };
};

describe('slidesToRender', () => {
  it('renders every slide of the size group the first time', () => {
    const project = base();
    expect(slidesToRender(null, project, groupOf(project))).toEqual(['slide-0', 'slide-1', 'slide-2']);
  });

  it('renders nothing when the project is the same', () => {
    const project = base();
    expect(slidesToRender(project, project, groupOf(project))).toEqual([]);
  });

  it('renders only the slide whose content changed', () => {
    const before = base();
    expect(slidesToRender(before, editSlide(before, 1, recolour), groupOf(before))).toEqual(['slide-1']);
  });

  it('renders only a slide added at the end', () => {
    const before = base();
    const template = before.slides[0] as Slide;
    const after = { ...before, slides: [...before.slides, { ...template, id: 'slide-new', layers: [] }] };
    expect(slidesToRender(before, after, groupOf(before))).toEqual(['slide-new']);
  });

  it('renders every slide that shares a panorama with a changed slide', () => {
    const before = withPanorama();
    const after = editSlide(before, 0, (slide) => ({ ...slide, layers: [] }));
    expect(slidesToRender(before, after, groupOf(before))).toEqual(['slide-0', 'slide-1']);
  });

  it('renders the slides of a panorama whose background changed', () => {
    const before = withPanorama();
    const after: Project = { ...before, panoramas: [{ id: 'pano', background: { type: 'solid', colour: '#000000' } }] };
    expect(slidesToRender(before, after, groupOf(before))).toEqual(['slide-0', 'slide-1']);
  });

  it.each([
    ['gains', false, true],
    ['loses', true, false],
    ['keeps', true, true],
  ])('renders the whole size group when a changed slide %s a spanned layer', (_name, spannedBefore, spannedAfter) => {
    const before = editSlide(base(), 1, (slide) => ({ ...slide, layers: [shape('b', { spanSlides: spannedBefore })] }));
    const after = editSlide(before, 1, (slide) => ({ ...slide, layers: [shape('b', { spanSlides: spannedAfter, x: 900 })] }));
    expect(slidesToRender(before, after, groupOf(before))).toEqual(['slide-0', 'slide-1', 'slide-2']);
  });

  it('renders nothing on reorder when no slide spans or shares a panorama', () => {
    const before = base();
    const after = { ...before, slides: [...before.slides].reverse() };
    expect(slidesToRender(before, after, groupOf(before))).toEqual([]);
  });

  it('renders the whole size group on reorder when a slide spans', () => {
    const before = editSlide(base(), 0, (slide) => ({ ...slide, layers: [shape('a', { spanSlides: true })] }));
    const after = { ...before, slides: [...before.slides].reverse() };
    expect(slidesToRender(before, after, groupOf(before))).toEqual(['slide-2', 'slide-1', 'slide-0']);
  });

  it('renders the panorama slides whose place in it changed on reorder', () => {
    const before = withPanorama();
    const [first, second, third] = before.slides as [Slide, Slide, Slide];
    const after = { ...before, slides: [second, first, third] };
    expect(slidesToRender(before, after, groupOf(before))).toEqual(['slide-1', 'slide-0']);
  });

  it('never renders slides of another size group', () => {
    const before = base();
    const other = { ...before.slides[2], id: 'other', groupId: 'group-2' } as Slide;
    const project: Project = {
      ...before,
      sizeGroups: [...before.sizeGroups, { id: 'group-2', label: 'Tablet', designSpace: { width: 2064, height: 2752 }, targetSizeIds: ['ipad-13'] }],
      slides: [...before.slides, other],
    };
    expect(slidesToRender(project, editSlide(project, 3, recolour), groupOf(project))).toEqual([]);
  });

  it('renders every slide when the locales change', () => {
    const before = base();
    const after: Project = { ...before, locales: [...before.locales, { code: 'de', label: 'Deutsch', dir: 'ltr', isDefault: false }] };
    expect(slidesToRender(before, after, groupOf(before))).toEqual(['slide-0', 'slide-1', 'slide-2']);
  });
});

describe('placeholderColour', () => {
  const slideWith = (background: Slide['background']): Slide => ({ ...(base().slides[0] as Slide), background });

  it.each([
    ['a solid background', { type: 'solid', colour: '#112233' }, '#112233'],
    ['the first gradient stop', { type: 'gradient', kind: 'linear', angle: 0, stops: [{ colour: '#445566', position: 0 }, { colour: '#000000', position: 1 }] }, '#445566'],
    ['the mesh base', { type: 'mesh', base: '#778899', glows: [] }, '#778899'],
    ['the first pattern colour', { type: 'pattern', patternId: 'dots', scale: 1, opacity: 1, colours: ['#ABCDEF', '#000000'] }, '#ABCDEF'],
    ['a neutral grey for an image', { type: 'image', asset: 'a'.repeat(64), blur: 0, darken: 0, position: { x: 0.5, y: 0.5 }, scale: 1 }, '#808080'],
    ['the fill of its panorama', { type: 'panorama', panoramaId: 'pano' }, '#336699'],
    ['a neutral grey for a missing panorama', { type: 'panorama', panoramaId: 'gone' }, '#808080'],
  ] as [string, Slide['background'], string][])('uses %s', (_name, background, expected) => {
    expect(placeholderColour(withPanorama(), slideWith(background))).toBe(expected);
  });
});
