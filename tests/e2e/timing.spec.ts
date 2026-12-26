import { loadavg } from 'node:os';
import { rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { bundledFonts } from '../../src/renderer/assets/fonts/fonts';
import { addPictures, chooseDrawnFiles, drawFiles } from './images';
import { lowestSample, perfLimit } from './limits';
import { launch, type Launched } from './launch';

// The configuration runs this file on its own, after every other test, so no other app shares the CPU while it measures.
let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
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
