import { describe, expect, it } from 'vitest';
import { assetUsage } from '../../../../src/renderer/state/assets';
import type { Asset, Project } from '../../../../src/shared/model/types';
import { deviceLayer, imageLayer, projectWith, shape } from './fixtures';

const photo = 'a'.repeat(64);
const screen = 'b'.repeat(64);
const unused = 'c'.repeat(64);
const asset = (sha256: string): Asset => ({ sha256, ext: 'png', kind: 'image', width: 10, height: 10 });
const image = { type: 'image', asset: photo, blur: 0, darken: 0, position: { x: 0.5, y: 0.5 }, scale: 1 } as const;

describe('assetUsage', () => {
  it('lists every asset with the slides that draw it, through backgrounds, panoramas, image layers and screenshots', () => {
    const start = projectWith([], [], [], [shape('plain')]);
    const project: Project = {
      ...start,
      assets: [asset(photo), asset(screen), asset(unused)],
      panoramas: [{ id: 'pano', background: image }],
      slides: start.slides.map((slide, index) => {
        if (index === 0) return { ...slide, background: { type: 'panorama', panoramaId: 'pano' } };
        if (index === 1) return { ...slide, layers: [imageLayer('hidden', screen, { hidden: true })] };
        if (index === 2) {
          return {
            ...slide,
            background: image,
            layers: [deviceLayer('phone', screen)],
          };
        }
        return slide;
      }),
    };
    expect(assetUsage(project)).toEqual(
      new Map([
        [photo, ['slide-0', 'slide-2']],
        [screen, ['slide-1', 'slide-2']],
        [unused, []],
      ]),
    );
  });
});
