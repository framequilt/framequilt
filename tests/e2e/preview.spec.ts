import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Command } from '../../src/renderer/state/commands';
import type { Layer, Project } from '../../src/shared/model/types';
import { addPictures } from './images';
import { assetStore, editorStore, launch, root, type Launched } from './launch';
import { perfLimit } from './limits';
import { recordRedraws, zoomSettled } from './settle';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
});

for (const failure of ['while it traces a shape', 'before it starts drawing'] as const) {
  test(`reports a draw that fails ${failure} as a warning, keeps the old picture and draws the slide again on the next change`, async () => {
    launched = await launch();
    const { page } = launched;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const width = page.getByRole('complementary', { name: 'Inspector' }).getByRole('spinbutton', { name: 'Width', exact: true });
    const warnings = page.getByRole('button', { name: '1 warning' });
    await page.getByRole('tab', { name: 'Elements' }).click();
    await page.getByRole('button', { name: 'Rectangle' }).click();
    await expect.poll(() => colourAt(page, 660, 1434)).toBe('#3D5AFE');
    await zoomSettled(page);
    const redraws = await recordRedraws(page);
    await page.evaluate(
      ({ kind, store }) => {
        // The changed rectangle fails once per picture size, so a draw for a new window size fails as well and only a second try would succeed.
        const failed = new Set<number>();
        const fail = (pictureWidth: number) => {
          if (store.getState().project.slides[0]?.layers[0]?.w !== 300 || failed.has(pictureWidth)) return;
          failed.add(pictureWidth);
          throw new Error('draw failed');
        };
        if (kind === 'while it traces a shape') {
          // The preview draws off screen.
          const proto = OffscreenCanvasRenderingContext2D.prototype;
          const original = Object.getOwnPropertyDescriptor(proto, 'roundRect')?.value as typeof proto.roundRect;
          proto.roundRect = function (...box) {
            fail(this.canvas.width);
            original.apply(this, box);
          };
          return;
        }
        // The off-screen canvas cannot be made, as when the page is out of memory.
        globalThis.OffscreenCanvas = class extends OffscreenCanvas {
          constructor(pictureWidth: number, pictureHeight: number) {
            fail(pictureWidth);
            super(pictureWidth, pictureHeight);
          }
        };
      },
      { kind: failure, store: await editorStore(page) },
    );
    await width.fill('300');
    await page.keyboard.press('Enter');
    await expect(warnings).toBeVisible();
    await warnings.click();
    await expect(page.getByText('This slide could not be drawn.', { exact: false })).toBeVisible();
    expect(await redraws()).toBe(0);
    await page.getByRole('button', { name: /^Undo/ }).click();
    // Only a new draw takes the warning away; it is one draw, and it changes the size if the window did while the draws failed.
    await expect(warnings).toBeHidden();
    await zoomSettled(page);
    expect(await redraws()).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
}

const slideCanvas = (page: Page, index = 0) => page.locator('canvas.slide-canvas').nth(index);

/** The colour of the picture at a design point of the blank project's phone slide, as #RRGGBB. */
const colourAt = (page: Page, x: number, y: number, index = 0) =>
  slideCanvas(page, index).evaluate(
    (node, point) => {
      const canvas = node as HTMLCanvasElement;
      const scale = canvas.width / 1320;
      const data = canvas.getContext('2d', { willReadFrequently: true })?.getImageData(Math.round(point.x * scale), Math.round(point.y * scale), 1, 1).data ?? [];
      return `#${[...data.slice(0, 3)].map((value) => value.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
    },
    { x, y },
  );

const fixtureLayer = async (fixture: string, slide: string, layer: string): Promise<Layer> => {
  const project = JSON.parse(await readFile(join(root, 'tests/fixtures/render', `${fixture}.json`), 'utf8')) as Project;
  const found = project.slides.find((candidate) => candidate.name === slide)?.layers.find((candidate) => candidate.name === layer);
  if (!found) throw new Error(`no ${layer} in ${fixture}.json`);
  return found;
};

test('draws images added through the asset store as the background, an image layer and a device screen', async () => {
  launched = await launch();
  const { page } = launched;
  await expect.poll(async () => Number(await slideCanvas(page).getAttribute('data-renders'))).toBeGreaterThanOrEqual(1);
  const { assets } = await addPictures(page, [
    { width: 1320, height: 2868, colour: '#2F6FED', detail: 0 },
    { width: 400, height: 400, colour: '#E8590C', detail: 0 },
    { width: 1290, height: 2796, colour: '#22B07D', detail: 0 },
  ]);
  const [background = '', photo = '', screen = ''] = assets.map((asset) => asset.sha256);
  const device = await fixtureLayer('golden', 'Tilted', 'Phone');
  const store = await editorStore(page);
  await store.evaluate(
    (editor, added) => {
      const slideId = editor.getState().slideId;
      editor.dispatch({ type: 'setSlideBackground', slideId, background: { type: 'image', asset: added.background, blur: 0, darken: 0, position: { x: 0.5, y: 0.5 }, scale: 1 } });
      for (const layer of added.layers) editor.dispatch({ type: 'addLayer', layer } as Command);
    },
    {
      background,
      layers: [
        { id: device.id, name: 'Photo', x: 100, y: 100, w: 400, h: 400, rotation: 0, opacity: 1, locked: false, hidden: false, type: 'image', asset: photo, fit: 'cover' },
        { ...device, screenshotAsset: screen },
      ] as Layer[],
    },
  );
  await expect.poll(() => colourAt(page, 300, 300)).toBe('#E8590C');
  expect(await colourAt(page, 1200, 60)).toBe('#2F6FED');
  // A device without its screenshot would report a warning.
  await expect(page.getByRole('button', { name: /warning/ })).toBeHidden();
});

test('holds ten slides with a 4K image each under the memory budget', async () => {
  launched = await launch();
  const { app, page } = launched;
  await expect.poll(async () => Number(await slideCanvas(page).getAttribute('data-renders'))).toBeGreaterThanOrEqual(1);
  const { assets, addMs } = await addPictures(
    page,
    Array.from({ length: 10 }, (_, index) => ({ width: 3840, height: 2160, colour: `hsl(${String(index * 36)}, 70%, 50%)`, detail: 400 })),
  );
  const store = await editorStore(page);
  await store.evaluate((editor, hashes) => {
    for (let i = 1; i < hashes.length; i += 1) editor.dispatch({ type: 'addSlide', name: `Slide ${String(i + 1)}` });
    editor.getState().project.slides.forEach((slide, index) => {
      const asset = hashes[index] ?? '';
      editor.dispatch({ type: 'setSlideBackground', slideId: slide.id, background: { type: 'image', asset, blur: 10, darken: 0.25, position: { x: 0.5, y: 0.5 }, scale: 1, grain: 0.12 } });
    });
  }, assets.map((asset) => asset.sha256));
  const slides = page.getByRole('listbox', { name: 'Slides' }).getByRole('option');
  await expect(slides).toHaveCount(10);
  // Visiting every slide draws each one, decoding its image.
  await slides.nth(9).focus();
  for (let i = 9; i >= 0; i -= 1) {
    await page.keyboard.press(i === 9 ? 'End' : 'ArrowLeft');
    await expect.poll(async () => Number(await slideCanvas(page, i).getAttribute('data-renders'))).toBeGreaterThanOrEqual(1);
    await page.waitForTimeout(150);
  }
  await page.waitForTimeout(500);
  await expect(page.getByRole('button', { name: /warning/ })).toBeHidden();
  const processes = await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().map((metric) => ({ type: metric.type, megabytes: metric.memory.workingSetSize / 1024 })));
  const megabytes = processes.reduce((sum, process) => sum + process.megabytes, 0);
  console.log(`memory by process: ${processes.map((process) => `${process.type} ${process.megabytes.toFixed(0)}`).join(', ')} MB`);
  const sorted = [...addMs].sort((a, b) => a - b);
  console.log(`ten 4K images: add ms median ${(sorted[5] ?? 0).toFixed(0)}, worst ${(sorted.at(-1) ?? 0).toFixed(0)}, total ${addMs.reduce((sum, ms) => sum + ms, 0).toFixed(0)}; memory over all app processes: ${megabytes.toFixed(0)} MB`);
  expect(megabytes).toBeLessThan(perfLimit(600, 'memory'));
});

const processMegabytes = (app: Launched['app']): Promise<Record<string, number>> =>
  app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().reduce<Record<string, number>>((sums, metric) => ({ ...sums, [metric.type]: (sums[metric.type] ?? 0) + metric.memory.workingSetSize / 1024 }), {}),
  );

test('frees removed images once undo no longer needs them, so memory falls back near where it started', async () => {
  test.setTimeout(120_000);
  // The browser frees a Blob's bytes when the page collects the Blob, which an idle page may put off; collecting before each
  // reading measures what is still held rather than when the collector runs.
  launched = await launch(['--js-flags=--expose-gc']);
  const { app, page } = launched;
  const collected = async (): Promise<Record<string, number>> => {
    await page.evaluate(() => {
      const { gc } = globalThis as unknown as { gc: () => void };
      gc();
      gc();
    });
    await page.waitForTimeout(1000);
    return processMegabytes(app);
  };
  await expect.poll(async () => Number(await slideCanvas(page).getAttribute('data-renders'))).toBeGreaterThanOrEqual(1);
  const store = await editorStore(page);
  const assetsInPage = await assetStore(page);
  const before = await collected();
  // Noise does not compress, so each file is about 12 MB and the ten removed images pass the 64 MB that may be kept for undo twice over.
  const { assets } = await addPictures(
    page,
    Array.from({ length: 10 }, (_, index) => ({ width: 2560, height: 1600, colour: `hsl(${String(index * 36)}, 70%, 50%)`, detail: 0, noise: 1600 })),
  );
  const hashes = assets.map((asset) => asset.sha256);
  await store.evaluate((editor, list) => {
    for (let i = 1; i < list.length; i += 1) editor.dispatch({ type: 'addSlide', name: `Slide ${String(i + 1)}` });
    editor.getState().project.slides.forEach((slide, index) => {
      editor.dispatch({ type: 'setSlideBackground', slideId: slide.id, background: { type: 'image', asset: list[index] ?? '', blur: 0, darken: 0, position: { x: 0.5, y: 0.5 }, scale: 1 } });
    });
  }, hashes);
  await page.waitForTimeout(800);
  const loaded = await processMegabytes(app);
  await store.evaluate((editor, list) => {
    for (const sha256 of list) editor.dispatch({ type: 'removeAsset', sha256 });
  }, hashes);
  const after = await collected();
  const kept = await assetsInPage.evaluate((assetsStore, list) => list.map((hash) => assetsStore.fileBytes(hash)), hashes);
  const keptMegabytes = kept.reduce((sum, bytes) => sum + bytes, 0) / 1024 / 1024;
  const total = (sums: Record<string, number>): number => Object.values(sums).reduce((sum, megabytes) => sum + megabytes, 0);
  const shown = (sums: Record<string, number>): string => `${total(sums).toFixed(0)} MB (${Object.entries(sums).map(([type, megabytes]) => `${type} ${megabytes.toFixed(0)}`).join(', ')})`;
  console.log(`ten removed images: before ${shown(before)}, loaded ${shown(loaded)}, after removal ${shown(after)}, ${keptMegabytes.toFixed(0)} MB kept for undo`);
  expect(kept[0]).toBe(0);
  expect(keptMegabytes).toBeLessThanOrEqual(64);
  // The encoded bytes live in the browser process. The page keeps memory from drawing and encoding the test pictures, which varies by tens of MB.
  expect(after['Browser'] ?? 0).toBeLessThan((before['Browser'] ?? 0) + keptMegabytes + perfLimit(25, 'memory'));
  expect(total(after)).toBeLessThan(total(loaded) - 50);
  expect(total(after)).toBeLessThan(perfLimit(600, 'memory'));
  await store.evaluate((editor) => {
    editor.undo();
  });
  await expect.poll(() => store.evaluate((editor) => editor.getState().project.assets.length)).toBe(1);
});

for (const where of ['visible', 'out of view'] as const) {
  test(`stays within the memory budget over 50 adds and removals of a 4K image on a slide ${where}, and undo brings the last one back`, async () => {
    test.setTimeout(180_000);
    launched = await launch();
    const { app, page } = launched;
    await expect.poll(async () => Number(await slideCanvas(page).getAttribute('data-renders'))).toBeGreaterThanOrEqual(1);
    const store = await editorStore(page);
    const index = where === 'visible' ? 0 : 9;
    const slideId = await store.evaluate((editor, last) => {
      for (let i = 1; i < 10; i += 1) editor.dispatch({ type: 'addSlide', name: `Slide ${String(i + 1)}` });
      editor.dispatch({ type: 'setCurrentSlide', slideId: editor.getState().project.slides[0]?.id ?? '' });
      return editor.getState().project.slides[last]?.id ?? '';
    }, index);
    await expect(page.getByRole('listbox', { name: 'Slides' }).getByRole('option')).toHaveCount(10);
    let colour = '';
    for (let cycle = 0; cycle < 50; cycle += 1) {
      const renders = Number(await slideCanvas(page, index).getAttribute('data-renders'));
      const { assets } = await addPictures(page, [{ width: 3840, height: 2160, colour: `hsl(${String(cycle * 7)}, 70%, 50%)`, detail: 400 }]);
      const sha256 = assets[0]?.sha256 ?? '';
      await store.evaluate((editor, { id, asset }) => {
        editor.dispatch({ type: 'setSlideBackground', slideId: id, background: { type: 'image', asset, blur: 0, darken: 0, position: { x: 0.5, y: 0.5 }, scale: 1 } });
      }, { id: slideId, asset: sha256 });
      if (where === 'visible') {
        await expect.poll(async () => Number(await slideCanvas(page, index).getAttribute('data-renders'))).toBeGreaterThan(renders);
        colour = await colourAt(page, 10, 10, index);
      }
      await store.evaluate((editor, asset) => {
        editor.dispatch({ type: 'removeAsset', sha256: asset });
      }, sha256);
      // The white picture of the removal must land here, or the next cycle takes it for the draw of its own image.
      if (where === 'visible') await expect.poll(() => colourAt(page, 10, 10, index)).toBe('#FFFFFF');
    }
    await page.waitForTimeout(800);
    if (where === 'out of view') expect(await slideCanvas(page, index).evaluate((node) => (node as HTMLCanvasElement).width)).toBe(0);
    const megabytes = Object.values(await processMegabytes(app)).reduce((sum, value) => sum + value, 0);
    console.log(`50 adds and removals, slide ${where}: ${megabytes.toFixed(0)} MB over all app processes`);
    expect(megabytes).toBeLessThan(perfLimit(600, 'memory'));
    await store.evaluate((editor) => {
      editor.undo();
    });
    await expect.poll(() => store.evaluate((editor, id) => editor.getState().project.slides.find((slide) => slide.id === id)?.background.type, slideId)).toBe('image');
    if (where === 'visible') await expect.poll(() => colourAt(page, 10, 10, index)).toBe(colour);
  });
}
