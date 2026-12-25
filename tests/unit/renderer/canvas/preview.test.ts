import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPreview } from '../../../../src/renderer/canvas/preview';
import type { Providers, RenderWarning } from '../../../../src/renderer/engine/render';
import { projectWith, shape } from '../state/fixtures';

vi.mock('../../../../src/renderer/engine/render', () => ({ renderSlide: () => Promise.resolve([]) }));

const providers: Providers = { image: () => Promise.resolve(null), element: () => Promise.resolve(null), font: () => Promise.resolve(true) };

// Runs queued animation frames by hand, and lets the draw queue's promises settle.
const frames: FrameRequestCallback[] = [];
const runFrames = async (): Promise<void> => {
  for (const frame of frames.splice(0)) frame(0);
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
};

describe('createPreview', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps drawing after the idle hook throws', async () => {
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return { canvas: this };
        }
      },
    );
    // Only what the preview touches on its visible canvas.
    vi.stubGlobal('document', {
      createElement: () => ({ width: 0, height: 0, dataset: {}, getContext: () => ({ globalCompositeOperation: '', drawImage: () => undefined }) }),
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const rendered: RenderWarning[][] = [];
    let idles = 0;
    const preview = createPreview(
      providers,
      (_id, warnings) => {
        rendered.push(warnings);
      },
      () => {
        idles += 1;
        if (idles === 1) throw new Error('trim failed');
      },
    );
    const project = projectWith([shape('a')]);
    preview.attach('slide-0', document.createElement('canvas'));
    preview.setVisible(['slide-0']);
    preview.setSize('slide-0', 10, 10);
    preview.update({ project, locale: 'en', groupId: project.sizeGroups[0]?.id ?? '', sizeId: undefined });
    await runFrames();
    preview.setSize('slide-0', 20, 20);
    await runFrames();
    expect(rendered).toEqual([[], []]);
  });
});
