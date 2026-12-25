import { devicePack, getDevice } from '../../shared/devices/devices';
import type { AssetHash, Id, Project, Slide } from '../../shared/model/types';
import { newDeviceLayer } from '../layers';
import { remapIds } from './tree';

/** `deviceId` is the device a slide without one gets for this screenshot. */
export type Screenshot = { asset: AssetHash; deviceId: string };

/**
 * Puts screenshot i on slide i of the size group: on the slide's first device, or on a new device added in the middle of a slide that
 * has none. Each screenshot past the last slide goes on a copy of that slide, named from `slideNames` and placed after it, while the
 * project stays within `slideLimit` slides; screenshots past that are not placed.
 */
export const placeScreenshots = (project: Project, groupId: Id, screenshots: readonly Screenshot[], slideNames: readonly string[], newId: () => Id, slideLimit: number): Project => {
  const design = project.sizeGroups.find((group) => group.id === groupId)?.designSpace;
  const slides = project.slides.filter((slide) => slide.groupId === groupId);
  const last = slides.at(-1);
  if (!design || !last) return project;

  const withScreenshot = (slide: Slide, shot: Screenshot): Slide => {
    const at = slide.layers.findIndex((layer) => layer.type === 'device');
    if (at >= 0) return { ...slide, layers: slide.layers.map((layer, index) => (index === at && layer.type === 'device' ? { ...layer, screenshotAsset: shot.asset } : layer)) };
    const device = getDevice(shot.deviceId) ?? devicePack.devices[0];
    return device ? { ...slide, layers: [...slide.layers, { ...newDeviceLayer(design, device, shot.asset), id: newId() }] } : slide;
  };

  const placed = new Map<Id, Slide>();
  slides.forEach((slide, index) => {
    const shot = screenshots[index];
    if (shot) placed.set(slide.id, withScreenshot(slide, shot));
  });
  const source = placed.get(last.id) ?? last;
  const room = Math.max(0, slideLimit - project.slides.length);
  const copies = screenshots
    .slice(slides.length, slides.length + room)
    .map((shot, index) => withScreenshot({ ...source, id: newId(), name: slideNames[index] ?? source.name, layers: remapIds(source.layers, newId) }, shot));
  return { ...project, slides: project.slides.flatMap((slide) => (slide === last ? [source, ...copies] : [placed.get(slide.id) ?? slide])) };
};
