import { loadavg } from 'node:os';
import { rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { bundledFonts } from '../../src/renderer/assets/fonts/fonts';
import { perfLimit } from './limits';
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
  const times: number[] = [];
  for (let run = 0; run < 3; run += 1) {
    times.push(
      await trigger(page, 'Fill').evaluate(async (button) => {
        const start = performance.now();
        if (button instanceof HTMLElement) button.click();
        await new Promise((resolve) => requestAnimationFrame(resolve));
        if (!document.querySelector('[role="dialog"]')) throw new Error('no popover');
        return performance.now() - start;
      }),
    );
    await page.keyboard.press('Escape');
    await expect(popover(page, 'Fill')).toBeHidden();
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
  const opens: number[] = [];
  for (let run = 0; run < 3; run += 1) {
    opens.push(
      await trigger(page, 'Font').evaluate(async (button) => {
        const start = performance.now();
        if (button instanceof HTMLElement) button.click();
        await new Promise((resolve) => requestAnimationFrame(resolve));
        if (!document.querySelector('[role="combobox"]')) throw new Error('no popover');
        return performance.now() - start;
      }),
    );
    if (run < 2) {
      await page.keyboard.press('Escape');
      await expect(popover(page, 'Font')).toBeHidden();
    }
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
