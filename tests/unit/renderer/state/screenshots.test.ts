import { describe, expect, it } from 'vitest';
import { getDevice } from '../../../../src/shared/devices/devices';
import type { DeviceLayer, Layer, Project } from '../../../../src/shared/model/types';
import { readImages } from '../../../../src/renderer/import-files';
import { placeScreenshots } from '../../../../src/renderer/state/screenshots';
import { deviceLayer, idCounter, projectWith, shape } from './fixtures';

const hash = (letter: string): string => letter.repeat(64);
const shot = (letter: string, deviceId = 'generic-phone') => ({ asset: hash(letter), deviceId });
const names = ['Slide 4', 'Slide 5', 'Slide 6'];
const limit = 200;
const devices = (project: Project, index: number): DeviceLayer[] => (project.slides[index]?.layers ?? []).filter((layer): layer is DeviceLayer => layer.type === 'device');
const screenshots = (project: Project): (string | null)[] => project.slides.map((slide) => slide.layers.find((layer): layer is DeviceLayer => layer.type === 'device')?.screenshotAsset ?? null);
const groupOf = (project: Project): string => project.sizeGroups[0]?.id ?? '';

describe('placeScreenshots', () => {
  it('puts image i on the first device of slide i and leaves later slides as they were when there are fewer images', () => {
    const project = projectWith([deviceLayer('d0', null), deviceLayer('second', null)], [deviceLayer('d1', null)], [deviceLayer('d2', hash('z'))]);
    const after = placeScreenshots(project, groupOf(project), [shot('a'), shot('b')], names, idCounter(), limit);
    expect(screenshots(after)).toEqual([hash('a'), hash('b'), hash('z')]);
    expect(devices(after, 0)[1]?.screenshotAsset).toBeNull();
    expect(after.slides[2]).toBe(project.slides[2]);
  });

  it('fills every slide when there are as many images as slides', () => {
    const project = projectWith([deviceLayer('d0', null)], [deviceLayer('d1', null)]);
    const after = placeScreenshots(project, groupOf(project), [shot('a'), shot('b')], names, idCounter(), limit);
    expect(screenshots(after)).toEqual([hash('a'), hash('b')]);
    expect(after.slides).toHaveLength(2);
  });

  it('adds a device of the suggested kind with the screenshot to a slide that has none, centred and as tall as fits', () => {
    const project = projectWith([shape('title')]);
    const after = placeScreenshots(project, groupOf(project), [shot('a', 'generic-tablet')], names, idCounter('aaaaaaaa'), limit);
    const [added] = devices(after, 0);
    const tablet = getDevice('generic-tablet');
    const design = project.sizeGroups[0]?.designSpace ?? { width: 0, height: 0 };
    expect(after.slides[0]?.layers.map((layer: Layer) => layer.id)).toEqual(['title', 'aaaaaaaa-0000-4000-8000-000000000001']);
    expect(added).toMatchObject({ deviceId: 'generic-tablet', finishId: tablet?.finishes[0]?.id, screenshotAsset: hash('a'), screenshotFit: 'cover', rotation: 0, name: tablet?.label });
    expect((added?.w ?? 0) / (added?.h ?? 1)).toBeCloseTo((tablet?.body.w ?? 0) / (tablet?.body.h ?? 1), 2);
    expect(Math.max((added?.w ?? 0) / design.width, (added?.h ?? 0) / design.height)).toBeCloseTo(0.8, 2);
    expect((added?.x ?? 0) + (added?.w ?? 0) / 2).toBeCloseTo(design.width / 2, 0);
    expect((added?.y ?? 0) + (added?.h ?? 0) / 2).toBeCloseTo(design.height / 2, 0);
  });

  it('copies the last slide for each extra image, with new ids and the screenshot replaced, right after the last slide of the size group', () => {
    const base = projectWith([deviceLayer('d0', null)], [shape('title'), deviceLayer('d1', null)]);
    const other = { id: 'tablet', label: 'Tablet', designSpace: { width: 2048, height: 2732 }, targetSizeIds: ['ipad-13'] };
    const tabletSlide = { ...(base.slides[0] ?? ({} as never)), id: 'tab-0', groupId: 'tablet', layers: [] };
    const project: Project = { ...base, sizeGroups: [...base.sizeGroups, other], slides: [...base.slides, tabletSlide] };
    const after = placeScreenshots(project, groupOf(project), [shot('a'), shot('b'), shot('c'), shot('d')], names, idCounter('bbbbbbbb'), limit);
    expect(after.slides.map((slide) => slide.name)).toEqual(['Slide 1', 'Slide 2', 'Slide 4', 'Slide 5', 'Slide 1']);
    expect(after.slides.at(-1)).toBe(tabletSlide);
    expect(screenshots(after).slice(0, 4)).toEqual([hash('a'), hash('b'), hash('c'), hash('d')]);
    const copy = after.slides[2];
    expect(copy?.layers.map((layer) => layer.type)).toEqual(['shape', 'device']);
    expect(new Set(after.slides.flatMap((slide) => [slide.id, ...slide.layers.map((layer) => layer.id)])).size).toBe(after.slides.reduce((sum, slide) => sum + 1 + slide.layers.length, 0));
  });

  it('places no more copies than the slide limit allows', () => {
    const project = projectWith([deviceLayer('d0', null)]);
    const after = placeScreenshots(project, groupOf(project), [shot('a'), shot('b'), shot('c')], names, idCounter(), 2);
    expect(screenshots(after)).toEqual([hash('a'), hash('b')]);
  });

  it('keeps the order of the other images when a file in the middle is refused', async () => {
    const files = ['1.png', '2.png', '3.png'].map((name, index) => new File([new Uint8Array([index === 1 ? 0 : 97 + index])], name));
    const { assets, refused } = await readImages(
      files,
      (bytes) => Promise.resolve((bytes[0] ?? 0) === 0 ? { ok: false, error: 'unreadable' } : { ok: true, asset: { sha256: String.fromCharCode(bytes[0] ?? 0).repeat(64), ext: 'png', kind: 'image', width: 9, height: 19 } }),
      () => undefined,
    );
    const project = projectWith([deviceLayer('d0', null)], [deviceLayer('d1', null)], [deviceLayer('d2', null)]);
    const after = placeScreenshots(project, groupOf(project), assets.map((asset) => ({ asset: asset.sha256, deviceId: 'generic-phone' })), names, idCounter(), limit);
    expect(refused).toEqual([{ name: '2.png', error: 'unreadable' }]);
    expect(screenshots(after)).toEqual([hash('a'), hash('c'), null]);
  });
});
