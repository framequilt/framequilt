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
