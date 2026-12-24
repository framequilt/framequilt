import type { Background, Id, Project, Slide } from '../../shared/model/types';

const panoramaOf = (slide: Slide | undefined): Id | null => (slide?.background.type === 'panorama' ? slide.background.panoramaId : null);
const spans = (slide: Slide | undefined): boolean => slide?.layers.some((layer) => layer.spanSlides === true) ?? false;

/**
 * Ids of the size group's slides, in strip order, whose pixels may differ between `before` and `after`.
 * Slides on one panorama share its slices, and spanned layers reach into neighbours, so those re-render together.
 */
export const slidesToRender = (before: Project | null, after: Project, groupId: Id): Id[] => {
  const strip = after.slides.filter((slide) => slide.groupId === groupId);
  if (!before || before.locales !== after.locales || before.sizeGroups !== after.sizeGroups) return strip.map((slide) => slide.id);
  const oldStrip = before.slides.filter((slide) => slide.groupId === groupId);
  const oldById = new Map(oldStrip.map((slide) => [slide.id, slide]));
  const changed = strip.filter((slide) => oldById.get(slide.id) !== slide);
  const moved = strip.filter((slide, index) => oldStrip[index]?.id !== slide.id);
  const touched = [...changed, ...changed.map((slide) => oldById.get(slide.id))];
  const removed = oldStrip.filter((slide) => !strip.some((candidate) => candidate.id === slide.id));

  if ([...touched, ...removed].some(spans) || (moved.length > 0 && [...strip, ...removed].some(spans))) return strip.map((slide) => slide.id);

  const panoramas = new Set(
    [...touched, ...removed, ...moved].map(panoramaOf).filter((id): id is Id => id !== null),
  );
  for (const panorama of after.panoramas) {
    if (before.panoramas.find((candidate) => candidate.id === panorama.id) !== panorama) panoramas.add(panorama.id);
  }
  const ids = new Set(changed.map((slide) => slide.id));
  return strip.filter((slide) => ids.has(slide.id) || panoramas.has(panoramaOf(slide) ?? '')).map((slide) => slide.id);
};

const neutral = '#808080';

const fillColour = (project: Project, background: Background): string => {
  switch (background.type) {
    case 'solid':
      return background.colour;
    case 'gradient':
      return background.stops[0]?.colour ?? neutral;
    case 'mesh':
      return background.base;
    case 'pattern':
      return background.colours[0] ?? neutral;
    case 'image':
      return neutral;
    case 'panorama': {
      const fill = project.panoramas.find((panorama) => panorama.id === background.panoramaId)?.background;
      return fill ? fillColour(project, fill) : neutral;
    }
  }
};

/** A flat colour that stands in for a slide whose picture has not been drawn yet. */
export const placeholderColour = (project: Project, slide: Slide): string => fillColour(project, slide.background);
