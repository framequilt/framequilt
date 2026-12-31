import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAssetStore } from '../../../../src/renderer/asset-store';
import { createPreview } from '../../../../src/renderer/canvas/preview';
import type { Providers, RenderInput, RenderWarning } from '../../../../src/renderer/engine/render';
import type { Asset } from '../../../../src/shared/model/types';
import { deviceLayer, projectWith, shape } from '../state/fixtures';

const drafts = vi.hoisted((): unknown[] => []);
vi.mock('../../../../src/renderer/engine/render', () => ({
  // Asks for the screenshots of the slide's devices, as a real draw does.
  renderSlide: async ({ draft, project, slideId, providers: { image } }: RenderInput) => {
    drafts.push(draft);
    for (const layer of project.slides.find(({ id }) => id === slideId)?.layers ?? []) if (layer.type === 'device' && layer.screenshotAsset) await image(layer.screenshotAsset);
    return [];
  },
}));

const providers: Providers = { image: () => Promise.resolve(null), element: () => Promise.resolve(null), font: () => Promise.resolve(true) };

// Runs queued animation frames by hand, and lets the draw queue's promises settle.
const frames: FrameRequestCallback[] = [];
const runFrames = async (): Promise<void> => {
  for (const frame of frames.splice(0)) frame(0);
  for (let turn = 0; turn < 100; turn += 1) await Promise.resolve();
};

// A store with the app's cache sizes, and what it decodes and closes.
const storeFor4K = () => {
  const size = { width: 2160, height: 3840 };
  const close = vi.fn();
  const decode = vi.fn(() => Promise.resolve({ ...size, close }));
  const assets = createAssetStore(decode);
  // The signature and the size field are all that the store reads of a PNG before it decodes one.
  const png = new DataView(new ArrayBuffer(33));
  [0x89504e47, 0x0d0a1a0a, 13, 0x49484452, size.width, size.height].forEach((word, index) => {
    png.setUint32(index * 4, word);
  });
  const add = async (): Promise<Asset> => {
    const added = await assets.add(new Uint8Array(png.buffer));
    if (!added.ok) throw new Error(added.error);
    return added.asset;
  };
  return { assets, add, decode, close };
};

describe('createPreview', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const stubPage = (): void => {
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
  };

  it('draws the changed slide as a draft during a drag and in full once the drag ends', async () => {
    stubPage();
    const preview = createPreview(providers, () => undefined);
    const project = projectWith([shape('a')], [shape('b')]);
    const [first, second] = project.slides;
    if (!first || !second) throw new Error('no slides');
    for (const { id } of project.slides) {
      preview.attach(id, document.createElement('canvas'));
      preview.setSize(id, 10, 10);
    }
    preview.setVisible([first.id, second.id]);
    const scene = { project, locale: 'en', groupId: project.sizeGroups[0]?.id ?? '', sizeId: undefined };
    preview.update(scene);
    await runFrames();
    drafts.length = 0;
    const draft = { sharpPixels: 0, sheetPixels: 90_000 };
    preview.setDraft(draft);
    preview.update({ ...scene, project: { ...project, slides: [{ ...first, layers: [shape('a', { x: 5 })] }, second] } });
    await runFrames();
    expect(drafts).toEqual([draft]);
    preview.setDraft(undefined);
    await runFrames();
    expect(drafts).toEqual([draft, undefined]);
    preview.setDraft(undefined);
    await runFrames();
    expect(drafts).toEqual([draft, undefined]);
  });

  it('decodes a 4K screenshot once for a drag that draws several slides again and again, and lets it go when the drag rests', async () => {
    stubPage();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { assets, add, decode, close } = storeFor4K();
    const { sha256 } = await add();
    const preview = createPreview({ ...providers, image: assets.image }, () => undefined, assets.trim);
    const project = projectWith([deviceLayer('phone', sha256)], [shape('a')], [shape('b')]);
    for (const { id } of project.slides) {
      preview.attach(id, document.createElement('canvas'));
      preview.setSize(id, 10, 10);
    }
    preview.setVisible(project.slides.map(({ id }) => id));
    const drag = async (): Promise<void> => {
      drafts.length = 0;
      for (let step = 1; step <= 10; step += 1) {
        const slides = project.slides.map((slide) => ({ ...slide, layers: slide.layers.map((layer) => ({ ...layer, x: step })) }));
        preview.update({ project: { ...project, slides }, locale: 'en', groupId: project.sizeGroups[0]?.id ?? '', sizeId: undefined });
        await runFrames();
        vi.advanceTimersByTime(30);
      }
      expect(drafts).toHaveLength(30);
    };
    decode.mockClear();
    await drag();
    expect(decode).toHaveBeenCalledTimes(0);
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(close).toHaveBeenCalledTimes(1);
    await drag();
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it('lets go of a 4K picture added to the library, though no slide is drawn for it', async () => {
    stubPage();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { assets, add, close } = storeFor4K();
    const preview = createPreview(providers, () => undefined, assets.trim);
    const project = projectWith([shape('a')]);
    preview.attach('slide-0', document.createElement('canvas'));
    preview.setVisible(['slide-0']);
    preview.setSize('slide-0', 10, 10);
    const scene = { project, locale: 'en', groupId: project.sizeGroups[0]?.id ?? '', sizeId: undefined };
    preview.update(scene);
    await runFrames();
    vi.advanceTimersByTime(1000);
    drafts.length = 0;
    preview.update({ ...scene, project: { ...project, assets: [await add()] } });
    await runFrames();
    expect(drafts).toHaveLength(0);
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('keeps drawing after the idle hook throws', async () => {
    stubPage();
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
