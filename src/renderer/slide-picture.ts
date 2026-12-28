import type { Layer, PanoramaFill, Project } from '../shared/model/types';
import { elementPack } from './assets/elements/elements';
import { provideFont } from './canvas/providers';
import { elementThumbnail } from './element-thumbnails';
import { offscreen } from './engine/canvas';
import type { Size } from './engine/mapping';
import { renderSlide, type Providers } from './engine/render';

/** What a small picture shows: a fill and, for devices, their layers in design units; the design is portrait without one. */
export type PictureScene = { fill: PanoramaFill; layers?: Layer[]; design?: Size };

/** The screenshot that device pictures show; a soft wallpaper drawn once, so it needs no file. */
export const sampleScreenshot = 'sample';

const drawSample = (): ImageBitmap => {
  const [width, height] = [360, 720];
  const ctx = offscreen(width, height);
  const ground = ctx.createLinearGradient(0, 0, width, height);
  ground.addColorStop(0, '#5B7CFA');
  ground.addColorStop(0.55, '#9D7BF0');
  ground.addColorStop(1, '#F2A65A');
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, width, height);
  for (const [x, y, radius, colour] of [[90, 260, 210, '#FFFFFF59'], [300, 500, 260, '#FFFFFF40']] as const) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  return ctx.canvas.transferToImageBitmap();
};
let sample: ImageBitmap | undefined;

const providers: Providers = {
  image: (hash) => Promise.resolve(hash === sampleScreenshot ? (sample ??= drawSample()) : null),
  font: provideFont,
  element: async (packId, elementId, recolour) => {
    const file = packId === elementPack.id ? elementPack.elements.find(({ id }) => id === elementId)?.file : undefined;
    const picture = file === undefined ? null : await elementThumbnail(file);
    return picture && recolour ? recolour.apply(picture) : picture;
  },
};
// A portrait design like the phone slides, so a picture shows how the fill sits on one.
const portrait = { width: 600, height: 800 };
const pictures = new Map<string, Promise<OffscreenCanvas | null>>();
// More than any section shows at once; past it the oldest pictures go, since models, finishes and slide shapes multiply.
const keptPictures = 120;

const projectFor = ({ fill, layers = [], design = portrait }: PictureScene): Project => ({
  id: 'picture',
  name: 'picture',
  schemaVersion: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  locales: [{ code: 'en', label: 'English', dir: 'ltr', isDefault: true }],
  sizeGroups: [{ id: 'group', label: 'picture', designSpace: design, targetSizeIds: [] }],
  slides: [{ id: 'slide', groupId: 'group', name: 'picture', background: fill, layers }],
  panoramas: [],
  assets: [],
  settings: { format: 'png', namingTemplate: '{index}' },
});

const draw = async (scene: PictureScene, width: number, height: number): Promise<OffscreenCanvas | null> => {
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  await renderSlide({ project: projectFor(scene), slideId: 'slide', locale: 'en', size: { width, height }, providers, context });
  return context.canvas;
};

/** The scene drawn by the slide renderer at `width` by `height` device pixels, once per key and size while kept; `key` must name the scene. */
export const slidePicture = (key: string, scene: PictureScene, width: number, height: number): Promise<OffscreenCanvas | null> => {
  const id = `${key} ${String(width)}x${String(height)}`;
  const kept = pictures.get(id) ?? draw(scene, width, height).catch(() => null);
  pictures.delete(id);
  pictures.set(id, kept);
  for (const oldest of pictures.keys()) {
    if (pictures.size <= keptPictures) break;
    pictures.delete(oldest);
  }
  return kept;
};
