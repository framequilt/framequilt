import { renderSlide, type Providers } from './engine/render';
import type { PanoramaFill, Project } from '../shared/model/types';

// Pictures of presets and patterns hold no images, fonts or elements.
const none: Providers = { image: () => Promise.resolve(null), font: () => Promise.resolve(false), element: () => Promise.resolve(null) };
// A portrait design like the phone slides, so a picture shows how the fill sits on one.
const design = { width: 600, height: 800 };
const pictures = new Map<string, Promise<OffscreenCanvas | null>>();

const projectFor = (background: PanoramaFill): Project => ({
  id: 'picture',
  name: 'picture',
  schemaVersion: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  locales: [{ code: 'en', label: 'English', dir: 'ltr', isDefault: true }],
  sizeGroups: [{ id: 'group', label: 'picture', designSpace: design, targetSizeIds: [] }],
  slides: [{ id: 'slide', groupId: 'group', name: 'picture', background, layers: [] }],
  panoramas: [],
  assets: [],
  settings: { format: 'png', namingTemplate: '{index}' },
});

const draw = async (fill: PanoramaFill, width: number, height: number): Promise<OffscreenCanvas | null> => {
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  await renderSlide({ project: projectFor(fill), slideId: 'slide', locale: 'en', size: { width, height }, providers: none, context });
  return context.canvas;
};

/** The fill drawn by the slide renderer at `width` by `height` device pixels, once per key and size; `key` must name the fill. */
export const backgroundPicture = (key: string, fill: PanoramaFill, width: number, height: number): Promise<OffscreenCanvas | null> => {
  const id = `${key} ${String(width)}x${String(height)}`;
  const kept = pictures.get(id) ?? draw(fill, width, height).catch(() => null);
  pictures.set(id, kept);
  return kept;
};
