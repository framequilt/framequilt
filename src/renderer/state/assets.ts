import type { AssetHash, Background, Id, Layer, PanoramaFill, Project } from '../../shared/model/types';

const usesInLayers = (layers: readonly Layer[], hash: AssetHash): boolean =>
  layers.some((layer) => (layer.type === 'image' && layer.asset === hash) || (layer.type === 'device' && layer.screenshotAsset === hash));

const fillOf = (project: Project, background: Background): PanoramaFill | undefined =>
  background.type === 'panorama' ? project.panoramas.find((panorama) => panorama.id === background.panoramaId)?.background : background;

/** For each asset of the project, the ids of the slides that draw it (background, panorama, image layer or device screenshot), in slide order. */
export const assetUsage = (project: Project): Map<AssetHash, Id[]> =>
  new Map(
    project.assets.map((asset) => {
      const hash = asset.sha256;
      const slides = project.slides.filter((slide) => {
        const fill = fillOf(project, slide.background);
        return (fill?.type === 'image' && fill.asset === hash) || usesInLayers(slide.layers, hash);
      });
      return [hash, slides.map((slide) => slide.id)];
    }),
  );

/** What deleting an asset takes from one slide: image layers, device screenshots, and its background (its own or its panorama's). */
export type AssetUse = { slideId: Id; slideName: string; layers: number; screenshots: number; background: boolean };

/** The slides that draw the asset, in slide order, with what each would lose. */
export const assetUses = (project: Project, hash: AssetHash): AssetUse[] =>
  project.slides.flatMap((slide) => {
    const fill = fillOf(project, slide.background);
    const use = {
      slideId: slide.id,
      slideName: slide.name,
      layers: slide.layers.filter((layer) => layer.type === 'image' && layer.asset === hash).length,
      screenshots: slide.layers.filter((layer) => layer.type === 'device' && layer.screenshotAsset === hash).length,
      background: fill?.type === 'image' && fill.asset === hash,
    };
    return use.layers > 0 || use.screenshots > 0 || use.background ? [use] : [];
  });
