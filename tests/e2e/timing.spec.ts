import { loadavg } from 'node:os';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { bundledFonts } from '../../src/renderer/assets/fonts/fonts';
import { addPictures, chooseDrawnFiles, drawFiles } from './images';
import { lowestSample, perfLimit } from './limits';
import { close, editorStore, launch, type Launched, root } from './launch';

// The configuration runs this file on its own, after every other test, so no other app shares the CPU while it measures.
let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });
const trigger = (page: Page, name: string) => inspector(page).getByRole('button', { name: new RegExp(`^${name}: `) });
const popover = (page: Page, name: string) => page.getByRole('dialog', { name });
const search = (page: Page) => popover(page, 'Font').getByRole('combobox', { name: 'Search fonts' });

const addText = async (page: Page) => {
  await page.getByRole('tab', { name: 'Text' }).click();
  await page.getByRole('button', { name: 'Add text' }).click();
};

const addRectangle = async (page: Page) => {
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
};

test('opens the colour popover within the time limit', async () => {
  launched = await launch();
  const { page } = launched;
  await addRectangle(page);
  const open = (): Promise<number> =>
    trigger(page, 'Fill').evaluate(async (button) => {
      const start = performance.now();
      if (button instanceof HTMLElement) button.click();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (!document.querySelector('[role="dialog"]')) throw new Error('no popover');
      return performance.now() - start;
    });
  const close = async () => {
    await page.keyboard.press('Escape');
    await expect(popover(page, 'Fill')).toBeHidden();
  };
  const times: number[] = [];
  for (let run = 0; run < 3; run += 1) {
    times.push(
      await lowestSample(await open(), perfLimit(100, 'time'), async () => {
        await close();
        return open();
      }),
    );
    await close();
  }
  console.log(`colour popover open ms ${times.map((time) => time.toFixed(1)).join(', ')}; load average ${loadavg().map((load) => load.toFixed(2)).join(' ')}`);
  for (const time of times) expect(time).toBeLessThan(perfLimit(100, 'time'));
});

test('opens the font popover and filters on each key within the time limits, and reports memory with every row seen', async () => {
  launched = await launch();
  const { app, page } = launched;
  await addText(page);
  const megabytes = () => app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().reduce((sum, metric) => sum + metric.memory.workingSetSize, 0) / 1024);
  const closedMemory = await megabytes();
  const open = async (run: number, sample: number): Promise<number> => {
    const time = await trigger(page, 'Font').evaluate(async (button) => {
      const start = performance.now();
      if (button instanceof HTMLElement) button.click();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (!document.querySelector('[role="combobox"]')) throw new Error('no popover');
      return performance.now() - start;
    });
    console.log(`font popover open ${String(run + 1)} sample ${String(sample)} ms ${time.toFixed(1)}; load average ${loadavg().map((load) => load.toFixed(2)).join(' ')}`);
    return time;
  };
  const close = async () => {
    await page.keyboard.press('Escape');
    await expect(popover(page, 'Font')).toBeHidden();
  };
  const opens: number[] = [];
  for (let run = 0; run < 3; run += 1) {
    if (run > 0) await close();
    let sample = 1;
    opens.push(
      await lowestSample(await open(run, sample), perfLimit(100, 'time'), async () => {
        await close();
        return open(run, (sample += 1));
      }),
    );
  }
  // Each key: the input event, React's render of the filtered list, and the layout that follows.
  const keys = await search(page).evaluate(async (node) => {
    if (!(node instanceof HTMLInputElement)) throw new Error('no search field');
    const times: number[] = [];
    const counts: number[] = [];
    for (const text of ['m', 'mo', 'mon', 'mo', 'm', '', 's', 'sa', 's', '']) {
      const start = performance.now();
      // The prototype setter, so React sees a changed value as it does for typing.
      Reflect.set(HTMLInputElement.prototype, 'value', text, node);
      node.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
      void node.closest('[role="dialog"]')?.getBoundingClientRect();
      times.push(performance.now() - start);
      counts.push(node.closest('[role="dialog"]')?.querySelectorAll('[role="option"]').length ?? 0);
    }
    return { times, counts };
  });
  await popover(page, 'Font').getByRole('listbox').evaluate(async (list) => {
    for (let top = 0; top <= list.scrollHeight; top += list.clientHeight / 2) {
      // Set inside the frame callback, so this frame lays out and observes the position; set after it, the next one would replace it unseen.
      await new Promise((resolve) => requestAnimationFrame(resolve));
      list.scrollTop = top;
    }
  });
  const loaded = () => page.evaluate(() => [...document.fonts].filter((face) => face.status === 'loaded').map((face) => face.family.replaceAll('"', '')));
  // Names the families still missing, so a failure says which row was never seen.
  await expect.poll(async () => {
    const families = await loaded();
    return bundledFonts.map((font) => font.id).filter((id) => !families.includes(id));
  }).toEqual([]);
  const openMemory = await megabytes();
  const load = loadavg().map((value) => value.toFixed(2)).join(' ');
  console.log(`font popover open ms ${opens.map((time) => time.toFixed(1)).join(', ')}; load average ${load}`);
  console.log(`font search ms per key max ${Math.max(...keys.times).toFixed(2)}, all ${keys.times.map((time) => time.toFixed(2)).join(', ')}; load average ${load}`);
  console.log(`memory MB closed ${closedMemory.toFixed(0)}, open with every row seen ${openMemory.toFixed(0)}; load average ${load}`);
  for (const time of opens) expect(time).toBeLessThan(perfLimit(100, 'time'));
  // The list had already changed when each time was taken: three families contain "mon".
  expect(keys.counts[2]).toBe(3);
  for (const time of keys.times) expect(time).toBeLessThan(perfLimit(16, 'time'));
});

test('imports ten 4K screenshots within the time limit and keeps answering clicks while it reads them', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Uploads' }).click();
  // The tab is there for the whole import; the search box comes only with the first image, which can be at the end.
  const target = page.getByRole('tab', { name: 'Uploads' });
  // From the moment a real click reaches the page to the frame after its handler ran: the wait a person feels.
  await page.evaluate(() => {
    const delays: number[] = [];
    Object.assign(window, { clickDelays: delays });
    document.addEventListener(
      'click',
      (event) => {
        requestAnimationFrame(() => delays.push(performance.now() - event.timeStamp));
      },
      { capture: true },
    );
  });
  const imports: number[] = [];
  const clicks: number[] = [];
  for (let run = 0; run < 3; run += 1) {
    await drawFiles(
      page,
      Array.from({ length: 10 }, (_, index) => ({ name: `run ${String(run)} screen ${String(index + 1)}.png`, width: 2160, height: 3840, colour: `hsl(${String(run * 120 + index * 11)}, 70%, 50%)`, detail: 400 })),
    );
    await page.evaluate(() => {
      (window as unknown as { clickDelays: number[] }).clickDelays.length = 0;
    });
    const started = Date.now();
    await chooseDrawnFiles(page, 'import-screenshots');
    const reading = page.getByRole('progressbar', { name: 'Adding images' });
    await expect(reading).toBeVisible();
    // The first click follows the sight of the bar at once: on a slow runner the import can end before a second look at the bar.
    do await target.click();
    while (await reading.isVisible());
    await expect(page.getByTestId('announcement')).toHaveText('10 screenshots placed on the slides');
    imports.push(Date.now() - started);
    // The last click records its delay on the next frame, so the read waits for one frame.
    clicks.push(...(await page.evaluate(() => new Promise<number[]>((resolve) => requestAnimationFrame(() => { resolve((window as unknown as { clickDelays: number[] }).clickDelays); })))));
    await page.getByRole('button', { name: 'Undo Import screenshots' }).click();
    await expect(page.getByRole('listbox', { name: 'Slides' }).getByRole('option')).toHaveCount(1);
  }
  const load = loadavg().map((value) => value.toFixed(2)).join(' ');
  console.log(`ten 4K screenshots import ms ${imports.join(', ')}; click to next frame during import ms ${clicks.map((time) => time.toFixed(1)).join(', ')}; load average ${load}`);
  expect(clicks.length).toBeGreaterThan(0);
  for (const time of imports) expect(time).toBeLessThan(perfLimit(5000, 'time'));
  for (const time of clicks) expect(time).toBeLessThan(perfLimit(100, 'time'));
});

test('scrolls a library of 1000 images within the frame budget', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Layers' }).click();
  // Each colour differs, so the store keeps all 1000 rather than one copy of equal bytes.
  await addPictures(page, Array.from({ length: 1000 }, (_, index) => ({ width: 64, height: 64 + (index % 3) * 32, colour: `rgb(${String(index % 256)}, ${String(Math.floor(index / 256) * 60)}, 128)`, detail: 0 })));
  await page.getByRole('tab', { name: 'Uploads' }).click();
  await expect(page.getByRole('listbox', { name: 'Images in this project' }).getByRole('option')).toHaveCount(1000);
  // Scrolls the section a fixed step each frame for 2.5 s and records the time between frames.
  const frames = await page.evaluate(
    () =>
      new Promise<number[]>((resolve, reject) => {
        const body = document.querySelector('.uploads')?.closest('.section-body');
        if (!(body instanceof HTMLElement)) {
          reject(new Error('no section body'));
          return;
        }
        const times: number[] = [];
        const step = (time: number): void => {
          times.push(time);
          body.scrollTop += 90;
          if (time - (times[0] ?? time) < 2500) requestAnimationFrame(step);
          else resolve(times.slice(1).map((at, index) => at - (times[index] ?? at)));
        };
        requestAnimationFrame(step);
      }),
  );
  const sorted = [...frames].sort((a, b) => a - b);
  const share = (part: number) => sorted[Math.min(sorted.length - 1, Math.floor(part * sorted.length))] ?? 0;
  console.log(`library of 1000 images, scroll frame ms over ${String(frames.length)} frames: median ${share(0.5).toFixed(1)}, 95th percentile ${share(0.95).toFixed(1)}, worst ${share(1).toFixed(1)}; load average ${loadavg().map((value) => value.toFixed(2)).join(' ')}`);
  expect(frames.length).toBeGreaterThan(perfLimit(60, 'frames'));
  expect(share(0.95)).toBeLessThan(perfLimit(16.7, 'time'));
});

/**
 * Types 90 characters into the focused wording field, one per frame, and returns the main-thread work each one costs: the input
 * handling plus the slide draw, which starts with the frame after the key and ends when the slide canvas counts a new render.
 */
const typingWork = (page: Page): Promise<number[]> =>
  page.evaluate(async () => {
    const field = document.getElementById('text-wording');
    const canvas = document.querySelector('[role="option"][aria-current="true"] canvas');
    if (document.activeElement !== field || !(canvas instanceof HTMLCanvasElement)) throw new Error('the wording field has no focus');
    const renders = (): number => Number(canvas.dataset['renders'] ?? 0);
    const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
    const rendered = (count: number) =>
      new Promise<void>((resolve) => {
        if (renders() > count) {
          resolve();
          return;
        }
        const observer = new MutationObserver(() => {
          if (renders() <= count) return;
          observer.disconnect();
          resolve();
        });
        observer.observe(canvas, { attributes: true, attributeFilter: ['data-renders'] });
      });
    const words = 'Plan *every* week in one _calm_ glance ';
    const work: number[] = [];
    for (let index = 0; index < 90; index += 1) {
      await nextFrame();
      const count = renders();
      const typed = performance.now();
      // Inserts as typing does, with the input event and the field's own undo entry.
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      document.execCommand('insertText', false, words[index % words.length] ?? ' ');
      const handled = performance.now() - typed;
      const frame = await nextFrame();
      await rendered(count);
      work.push(handled + performance.now() - frame);
    }
    return work;
  });

test('types into a text on a slide with a device and five texts within the frame budget', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Uploads' }).click();
  await drawFiles(page, [{ width: 1290, height: 2796, colour: '#3D5AFE', detail: 40, name: 'Home.png' }]);
  await chooseDrawnFiles(page, 'import-screenshots');
  await expect.poll(async () => page.locator('[role="option"][aria-current="true"] canvas').getAttribute('data-renders')).not.toBeNull();
  for (let count = 0; count < 5; count += 1) await addText(page);
  await expect(page.getByRole('tabpanel', { name: 'Text' }).getByRole('tree').getByRole('treeitem')).toHaveCount(5);
  await expect(page.locator('#text-wording')).toBeFocused();
  const work = await typingWork(page);
  const sorted = [...work].sort((a, b) => a - b);
  const share = (part: number) => sorted[Math.min(sorted.length - 1, Math.floor(part * sorted.length))] ?? 0;
  console.log(`typing with a device and five texts, work ms per typed character over ${String(work.length)}: median ${share(0.5).toFixed(1)}, 95th percentile ${share(0.95).toFixed(1)}, worst ${share(1).toFixed(1)}; load average ${loadavg().map((value) => value.toFixed(2)).join(' ')}`);
  expect(share(0.95)).toBeLessThan(perfLimit(16.7, 'time'));
});

test('makes an imported 2 MB font usable within the time limit', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await page.getByRole('tabpanel', { name: 'Text' }).getByRole('button', { name: /^Font: / }).click();
  // A bundled WOFF2 grown to 2 MB with a private data block, which loaders skip; the header fields are at the offsets the WOFF2 format sets.
  const font = await readFile(join(root, 'src/renderer/assets/fonts/caveat/caveat-latin-wght-normal.woff2'));
  const start = Math.ceil(font.length / 4) * 4;
  const grown = Buffer.alloc(2 * 1024 * 1024);
  font.copy(grown);
  grown.writeUInt32BE(grown.length, 8);
  // The decoder refuses a file larger than the font it declares, so the declared size grows with it.
  grown.writeUInt32BE(grown.length * 2, 16);
  grown.writeUInt32BE(start, 40);
  grown.writeUInt32BE(grown.length - start, 44);
  const ms = await page.evaluate(async (encoded) => {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const input = document.querySelector('[data-testid="import-font"]');
    if (!(input instanceof HTMLInputElement)) throw new Error('no font input');
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'Large.woff2', { type: 'font/woff2' }));
    const started = performance.now();
    input.files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    for (;;) {
      const option = [...document.querySelectorAll('[role="option"]')].find((node) => node.textContent === 'Large');
      if (option && [...document.fonts].some((face) => face.family.startsWith('user-') && face.status === 'loaded')) return performance.now() - started;
      if (performance.now() - started > 10_000) throw new Error('the font never became usable');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }, grown.toString('base64'));
  console.log(`2 MB font import usable ms ${ms.toFixed(1)}; load average ${loadavg().map((load) => load.toFixed(2)).join(' ')}`);
  expect(ms).toBeLessThan(perfLimit(1000, 'time'));
});

test.describe('a pattern fill on a strip of ten slides', () => {
  type Strip = 'panorama' | 'separate';
  type Fill = { type: 'pattern'; patternId: string; scale: number; opacity: number; colours: string[] };
  const fillOf = (patternId: string, scale: number): Fill => ({ type: 'pattern', patternId, scale, opacity: 0.35, colours: ['#F4F1FF', '#7C6CF0'] });
  const percentile = (values: number[], share: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))] ?? 0;
  const stats = (values: number[]) => `median ${percentile(values, 0.5).toFixed(1)}, 95th percentile ${percentile(values, 0.95).toFixed(1)}, worst ${percentile(values, 1).toFixed(1)}`;
  const load = () => loadavg().map((value) => value.toFixed(2)).join(' ');
  const renders = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLCanvasElement>('canvas.slide-canvas')].reduce((sum, canvas) => sum + Number(canvas.dataset['renders'] ?? 0), 0));

  type FillSetter = (strip: Strip, fill: Fill, gestureId?: string) => void;

  // No command makes or changes a panorama, so the project's list holds one panorama, replaced on each change, and the
  // slides point at it. A list that grew on every frame would slow each later measurement.
  const installFillSetter = async (page: Page) => {
    const store = await editorStore(page);
    await store.evaluate((editor) => {
      const setPatternFill: FillSetter = (strip, fill, gestureId) => {
        const { project } = editor.getState();
        const id = '00000000-0000-4000-8000-000000000001';
        if (strip === 'panorama') project.panoramas.splice(0, project.panoramas.length, { id, background: fill });
        for (const slide of project.slides) {
          const background = strip === 'panorama' ? { type: 'panorama' as const, panoramaId: id } : fill;
          editor.dispatch({ type: 'setSlideBackground', slideId: slide.id, background, ...(gestureId === undefined ? {} : { gestureId }) });
        }
      };
      Object.assign(window, { setPatternFill });
    });
  };

  const showFill = (page: Page, strip: Strip, fill: Fill) =>
    page.evaluate(({ kind, background }) => { (window as unknown as { setPatternFill: FillSetter }).setPatternFill(kind, background); }, { kind: strip, background: fill });

  const tenSlides = async (page: Page) => {
    const store = await editorStore(page);
    await store.evaluate((editor) => {
      for (let i = 0; i < 9; i += 1) editor.dispatch({ type: 'addSlide', name: `Slide ${String(i + 2)}` });
    });
    await expect(page.getByRole('option')).toHaveCount(10);
    // The measurements count on at least three slides in view, each drawn again for every change.
    await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLCanvasElement>('canvas.slide-canvas')].filter((canvas) => canvas.width > 0).length)).toBeGreaterThanOrEqual(3);
  };

  // Waits until no slide has drawn for a while, so a measurement starts with no draw left over from the setup.
  const settled = async (page: Page) => {
    let before = -1;
    for (let now = await renders(page); now !== before; now = await renders(page)) {
      before = now;
      await page.waitForTimeout(400);
    }
  };

  // Runs `change` in every frame for a second, then waits one frame more so the last draw is counted; returns the frame intervals.
  const framesWhile = (page: Page, change: string): Promise<number[]> =>
    page.evaluate(
      (name) =>
        new Promise<number[]>((resolve) => {
          const run = (window as unknown as Record<string, (frame: number) => void>)[name];
          const times: number[] = [];
          const step = (time: number): void => {
            times.push(time);
            run?.(times.length);
            if (time - (times[0] ?? time) < 1000) requestAnimationFrame(step);
            else requestAnimationFrame((last) => { resolve([...times, last].slice(1).map((at, index) => at - (times[index] ?? at))); });
          };
          requestAnimationFrame(step);
        }),
      change,
    );

  for (const strip of ['panorama', 'separate'] as const) {
    test(`keeps a drag that changes the fill on every frame within the time limit, as ${strip === 'panorama' ? 'one panorama' : 'ten separate fills'}`, async () => {
      test.setTimeout(240_000);
      launched = await launch();
      const { page } = launched;
      await tenSlides(page);
      await installFillSetter(page);
      const results: { label: string; p95: number }[] = [];
      for (const patternId of ['dots', 'stripes', 'grid']) {
        for (const scale of [0.1, 0.2, 1, 2.6, 10]) {
          await showFill(page, strip, fillOf(patternId, scale));
          await settled(page);
          const before = await renders(page);
          // Each frame sets a new strength, as dragging a strength control does, in one undo step.
          await page.evaluate(({ kind, fill, gestureId }) => {
            const { setPatternFill } = window as unknown as { setPatternFill: FillSetter };
            Object.assign(window, { patternDrag: (frame: number) => { setPatternFill(kind, { ...fill, opacity: 0.2 + (frame % 60) / 100 }, gestureId); } });
          }, { kind: strip, fill: fillOf(patternId, scale), gestureId: `drag-${patternId}-${String(scale)}` });
          const frames = await framesWhile(page, 'patternDrag');
          const drawn = (await renders(page)) - before;
          const label = `${strip}, ${patternId} at ${String(scale * 100)} %`;
          console.log(`pattern fill drag, ${label}: frame ms over ${String(frames.length)} frames: ${stats(frames)}; slide renders ${String(drawn)}; load average ${load()}`);
          results.push({ label, p95: percentile(frames, 0.95) });
          expect.soft(drawn, `slides drawn during the drag, ${label}`).toBeGreaterThan(0);
        }
      }
      for (const { label, p95 } of results) expect.soft(p95, `95th percentile frame ms, ${label}`).toBeLessThan(perfLimit(33.4, 'time'));
    });
  }

  test('keeps a layer drag over a fine pattern panorama within the frame budget', async () => {
    test.setTimeout(120_000);
    launched = await launch();
    const { page } = launched;
    await tenSlides(page);
    await installFillSetter(page);
    await addRectangle(page);
    const store = await editorStore(page);
    const layerId = await store.evaluate((editor) => editor.getState().selection[0] ?? '');
    expect(layerId).not.toBe('');
    for (const patternId of ['dots', 'stripes', 'grid']) {
      await showFill(page, 'panorama', fillOf(patternId, 0.1));
      await settled(page);
      const before = await renders(page);
      await store.evaluate((editor, { id, gestureId }) => {
        Object.assign(window, {
          layerDrag: (frame: number) => {
            editor.dispatch({ type: 'moveLayers', moves: [{ id, dx: Math.sin(frame / 10) * 8, dy: Math.cos(frame / 13) * 6 }], gestureId });
          },
        });
      }, { id: layerId, gestureId: `layer-drag-${patternId}` });
      const frames = await framesWhile(page, 'layerDrag');
      const drawn = (await renders(page)) - before;
      console.log(`layer drag over a ${patternId} panorama at 10 %: frame ms over ${String(frames.length)} frames: ${stats(frames)}; slide renders ${String(drawn)}; load average ${load()}`);
      expect(drawn).toBeGreaterThanOrEqual(frames.length * perfLimit(0.8, 'ratio'));
      expect.soft(percentile(frames, 0.95), `95th percentile frame ms, ${patternId}`).toBeLessThan(perfLimit(16.7, 'time'));
    }
  });
});
