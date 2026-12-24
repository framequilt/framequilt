import type { Id, Layer, Project, Slide } from '../../shared/model/types';
import { paintedBounds } from './bounds';
import { intersectRects, type Rect } from './geometry';
import { spanOffset } from './mapping';

/** A spanned layer from another slide, with the layer list it belongs to, its x shift and its painted bounds after the shift, in design units. */
export type VisitingLayer = { layer: Layer; layers: readonly Layer[]; offset: number; bounds: Rect };

/** Ids listed as children of a group in `layers`; they draw through their group, not on their own. A group listing itself is not hidden by that. */
export const groupedIds = (layers: readonly Layer[]): Set<Id> =>
  new Set(layers.flatMap((layer) => (layer.type === 'group' ? layer.children.filter((id) => id !== layer.id) : [])));

const groupSlides = (project: Project, slide: Slide): Slide[] => project.slides.filter((candidate) => candidate.groupId === slide.groupId);

/** The ordered slides of the size group of `slide` that use the same panorama, and the position of `slide` among them. */
export const panoramaStrip = (project: Project, slide: Slide, panoramaId: Id): { index: number; slides: Slide[] } => {
  const slides = groupSlides(project, slide).filter((candidate) => candidate.background.type === 'panorama' && candidate.background.panoramaId === panoramaId);
  return { index: slides.indexOf(slide), slides };
};

/**
 * Top-level spanned layers of the other slides in the size group whose painted bounds reach `area`, the visible part of the target
 * in design units of `slide`. Slides sit one visible width apart, so neighbours meet even when the content is letterboxed sideways.
 */
export const visitingLayers = (project: Project, slide: Slide, area: Rect): VisitingLayer[] => {
  const slides = groupSlides(project, slide);
  const here = slides.indexOf(slide);
  return slides.flatMap((home, homeIndex) => {
    if (home === slide) return [];
    const offset = spanOffset(homeIndex, here, area.width);
    const grouped = groupedIds(home.layers);
    return home.layers
      .filter((layer) => layer.spanSlides && !layer.hidden && !grouped.has(layer.id))
      .map((layer) => {
        const bounds = paintedBounds(layer, home.layers);
        return { layer, layers: home.layers, offset, bounds: { ...bounds, x: bounds.x + offset } };
      })
      .filter((visitor) => intersectRects(visitor.bounds, area));
  });
};
