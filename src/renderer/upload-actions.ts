import { devicePack } from '../shared/devices/devices';
import type { Asset, Id, Point } from '../shared/model/types';
import { fittingDevice } from './device-fit';
import { newImageLayer } from './layers';
import type { EditorStore } from './state/store';

// Design units between pictures placed together, so each stays visible.
const cascade = 20;

const addAssets = (store: EditorStore, assets: readonly Asset[], gestureId: string, label: string): void => {
  for (const asset of assets) store.dispatch({ type: 'addAsset', asset, gestureId, label });
};

/** Adds the images to the project's library as one undo step; images it already has keep their first name. */
export const addToLibrary = (store: EditorStore, assets: readonly Asset[]): void => {
  addAssets(store, assets, crypto.randomUUID(), assets.length > 1 ? 'history.addImages' : 'history.addAsset');
};

/** Adds each image as a layer of the slide, centred on `at` (the slide's centre without it), as one undo step. */
export const placeImages = (store: EditorStore, assets: readonly Asset[], slideId: Id, layerName: (asset: Asset) => string, at?: Point): void => {
  const gestureId = crypto.randomUUID();
  const label = 'history.addImageLayer';
  addAssets(store, assets, gestureId, label);
  store.dispatch({ type: 'setCurrentSlide', slideId });
  const { project } = store.getState();
  const groupId = project.slides.find((slide) => slide.id === slideId)?.groupId;
  const design = project.sizeGroups.find((group) => group.id === groupId)?.designSpace;
  if (!design) return;
  assets.forEach((asset, index) => {
    const centre = at && { x: at.x + index * cascade, y: at.y + index * cascade };
    store.dispatch({ type: 'addLayer', layer: newImageLayer(design, asset, layerName(asset), centre), gestureId, label });
  });
};

/** Makes the first image the screenshot of the devices and adds the others to the library, as one undo step. */
export const setScreenshot = (store: EditorStore, assets: readonly Asset[], slideId: Id, deviceIds: Id[]): void => {
  const [first] = assets;
  if (!first) return;
  const gestureId = crypto.randomUUID();
  const label = 'history.setScreenshot';
  addAssets(store, assets, gestureId, label);
  store.dispatch({ type: 'setCurrentSlide', slideId });
  store.dispatch({ type: 'setLayerProps', layerIds: deviceIds, patch: { type: 'device', screenshotAsset: first.sha256 }, gestureId, label });
};

/** Puts image i on slide i of the current size group, one undo step; `slideName` names slide `number` when one has to be added. */
export const importScreenshots = (store: EditorStore, assets: readonly Asset[], slideName: (number: number) => string): void => {
  if (assets.length === 0) return;
  const { project, sizeGroupId } = store.getState();
  const count = project.slides.filter((slide) => slide.groupId === sizeGroupId).length;
  const fallback = devicePack.devices[0]?.id ?? '';
  store.dispatch({
    type: 'importScreenshots',
    screenshots: assets.map((asset) => ({ asset, deviceId: fittingDevice({ width: asset.width ?? 0, height: asset.height ?? 0 })?.id ?? fallback })),
    slideNames: Array.from({ length: Math.max(0, assets.length - count) }, (_, index) => slideName(count + index + 1)),
  });
};
