import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Background, PanoramaFill, Project } from '../../src/shared/model/types';
import { pauseClock } from './clock';
import { addPictures } from './images';
import { holdKey } from './keys';
import { close, editorStore, launch, type Launched } from './launch';
import { interfaceFonts, setInterfaceFont, settle } from './settle';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

const project = async (page: Page): Promise<Project> => (await editorStore(page)).evaluate((store) => store.getState().project);
const backgrounds = async (page: Page): Promise<Background[]> => (await project(page)).slides.map((slide) => slide.background);
const fillOf = async (page: Page, index = 0): Promise<PanoramaFill | undefined> => {
  const current = await project(page);
  const background = current.slides[index]?.background;
  return background?.type === 'panorama' ? current.panoramas.find((panorama) => panorama.id === background.panoramaId)?.background : background;
};
const undo = (page: Page) => page.getByRole('button', { name: /^Undo/ });
const panel = (page: Page) => page.getByRole('tabpanel', { name: 'Background' });
const announcement = (page: Page) => page.getByTestId('announcement');
const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAwAAAAGEAAAAACCFfweAAAAEklEQVR4nGNsYMAOmHCI00UCAE6aAIywJIWTAAAAAElFTkSuQmCC';
const white: Background = { type: 'solid', colour: '#FFFFFF' };

const open = async (page: Page): Promise<void> => {
  await page.getByRole('tab', { name: 'Background' }).click();
  await expect(panel(page).getByRole('group', { name: 'Presets' })).toBeVisible();
};

const addSlides = async (page: Page, count: number): Promise<void> => {
  await (await editorStore(page)).evaluate((store, total) => {
    for (let index = 0; index < total; index += 1) store.dispatch({ type: 'addSlide', name: `Slide ${String(index + 2)}` });
    store.dispatch({ type: 'setCurrentSlide', slideId: store.getState().project.slides[0]?.id ?? '' });
  }, count);
  await expect(page.getByRole('listbox', { name: 'Slides' }).getByRole('option')).toHaveCount(count + 1);
};

// Two equal readings of the box, so a layout still settling after the last action never moves the target.
const stillBox = async (page: Page, locator: ReturnType<Page['locator']>) => {
  let before = await locator.boundingBox();
  for (;;) {
    await settle(page);
    const after = await locator.boundingBox();
    if (before && after && before.x === after.x && before.y === after.y && before.width === after.width && before.height === after.height) return after;
    before = after;
  }
};

test('applies a preset from the grid by pointer or keyboard as one undo step, and finds presets by name', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  const presets = panel(page).getByRole('group', { name: 'Presets' });
  await presets.getByRole('button', { name: 'Tide' }).click();
  expect(await fillOf(page)).toMatchObject({ type: 'gradient', kind: 'linear', stops: [{ colour: '#0E4D64' }, { colour: '#3FB5A3' }] });
  await expect(presets.getByRole('button', { name: 'Tide' })).toHaveAttribute('aria-pressed', 'true');
  await expect(undo(page)).toHaveAccessibleName('Undo Background preset');
  await expect(announcement(page)).toHaveText('Tide background applied.');
  await expect(presets.getByRole('button', { name: 'Tide' })).toBeFocused();
  await undo(page).click();
  expect(await backgrounds(page)).toEqual([white]);

  // One tab stop: the arrow keys move between presets and Enter applies the focused one.
  await presets.getByRole('button', { name: 'Paper' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(presets.getByRole('button', { name: 'Frost' })).toBeFocused();
  await expect(presets.locator('[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('Enter');
  expect(await fillOf(page)).toMatchObject({ type: 'gradient', angle: 200 });

  await panel(page).getByRole('searchbox', { name: 'Search presets' }).fill('NÎGHT BLOOM');
  await expect(presets.getByRole('button')).toHaveCount(1);
  await panel(page).getByRole('searchbox', { name: 'Search presets' }).fill('lagôon');
  await expect(presets.getByRole('button', { name: 'Lagoon' })).toBeVisible();
});

test('switches style keeping the first colour and grain, and gets back the values a style had in the same visit', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await panel(page).getByRole('group', { name: 'Presets' }).getByRole('button', { name: 'Ember' }).click();
  await panel(page).getByRole('radio', { name: 'Solid' }).check();
  expect(await fillOf(page)).toEqual({ type: 'solid', colour: '#3A0F2E', grain: 0.06 });
  await expect(undo(page)).toHaveAccessibleName('Undo Background style');
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  expect(await fillOf(page)).toMatchObject({ type: 'gradient', angle: 135, stops: [{ colour: '#3A0F2E' }, { colour: '#C2374F' }, { colour: '#F59E57' }] });
});

test('builds a three-stop gradient by keyboard alone, each change one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await panel(page).getByRole('radio', { name: 'Solid' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(panel(page).getByRole('radio', { name: 'Gradient' })).toBeChecked();
  const fill = await fillOf(page);
  expect(fill?.type === 'gradient' && fill.stops).toHaveLength(2);
  await panel(page).getByRole('button', { name: 'Add stop' }).focus();
  await page.keyboard.press('Enter');
  const third = panel(page).getByRole('slider', { name: 'Stop 3' });
  await expect(third).toBeFocused();
  await expect(announcement(page)).toHaveText('Stop added at 50 %.');
  await pauseClock(page);
  for (let key = 0; key < 3; key += 1) await page.keyboard.press('ArrowRight');
  await expect(third).toHaveAttribute('aria-valuenow', '53');
  const built = await fillOf(page);
  expect(built?.type === 'gradient' && built.stops.map((stop) => stop.position)).toEqual([0, 1, 0.53]);
  await undo(page).click();
  const unmoved = await fillOf(page);
  expect(unmoved?.type === 'gradient' && unmoved.stops.map((stop) => stop.position)).toEqual([0, 1, 0.5]);
  await undo(page).click();
  const removed = await fillOf(page);
  expect(removed?.type === 'gradient' && removed.stops).toHaveLength(2);
  // Delete on a focused stop removes it, but never below two.
  await panel(page).getByRole('slider', { name: 'Stop 1' }).focus();
  await page.keyboard.press('Delete');
  const kept = await fillOf(page);
  expect(kept?.type === 'gradient' && kept.stops).toHaveLength(2);
});

test('gives a key pressed right after a stop or a glow is added or removed to the one that takes focus', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  const stops = async () => {
    const fill = await fillOf(page);
    return fill?.type === 'gradient' ? fill.stops.map((stop) => stop.position) : [];
  };
  await panel(page).getByRole('button', { name: 'Add stop' }).focus();
  // No frame of the page runs between the keys.
  await pauseClock(page);
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  expect(await stops()).toEqual([0, 1, 0.51]);
  await page.keyboard.press('Delete');
  await page.keyboard.press('ArrowLeft');
  expect(await stops()).toEqual([0, 0.99]);
  await panel(page).getByRole('radio', { name: 'Mesh' }).check();
  await panel(page).getByRole('button', { name: 'Add glow' }).focus();
  await page.keyboard.press('Enter');
  const added = await fillOf(page);
  await page.keyboard.press('ArrowRight');
  const moved = await fillOf(page);
  if (added?.type !== 'mesh' || moved?.type !== 'mesh') throw new Error('no mesh');
  expect(moved.glows.at(-1)?.x).toBeCloseTo((added.glows.at(-1)?.x ?? 0) + 0.01, 5);
});

const addRectangle = async (page: Page): Promise<void> => {
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
};
const firstSlideLayers = async (page: Page) => (await project(page)).slides[0]?.layers;

for (const theme of ['dark', 'light'] as const) {
  test(`gives the focus of a removed glow to the next, the previous, then Add glow, with a ring in ${theme}, and never deletes the selected layer`, async () => {
    launched = await launch();
    const { page } = launched;
    await page.emulateMedia({ colorScheme: theme });
    await pauseClock(page);
    await addRectangle(page);
    const before = await firstSlideLayers(page);
    await open(page);
    await panel(page).getByRole('radio', { name: 'Mesh' }).check();
    const dots = panel(page).getByRole('group', { name: 'Glow positions' }).getByRole('button');
    const add = panel(page).getByRole('button', { name: 'Add glow' });
    const ring = () => page.evaluate(() => getComputedStyle(document.activeElement ?? document.body).outlineStyle);
    while ((await dots.count()) < 3) await add.click();
    await dots.nth(1).focus();
    const [, , third] = await dots.evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).style.left));
    // The texts of the steps before are written in later frames; a recording started before them would catch them.
    await page.clock.runFor(1000);
    const said = await recordSpoken(page);
    await page.keyboard.press('Delete');
    await expect(dots.nth(1)).toBeFocused();
    expect(await dots.nth(1).evaluate((node) => node.style.left)).toBe(third);
    await page.clock.runFor(1000);
    expect(await said()).toEqual(['Glow removed.']);
    await page.keyboard.press('Delete');
    await expect(dots).toHaveCount(1);
    await expect(dots.first()).toBeFocused();
    expect(await ring()).toBe('solid');
    await page.keyboard.press('Delete');
    await expect(add).toBeFocused();
    expect(await ring()).toBe('solid');
    for (const key of ['Delete', 'Backspace', 'ArrowLeft']) await page.keyboard.press(key);
    expect(await firstSlideLayers(page)).toEqual(before);
    await page.clock.runFor(1000);
    await expect(add).toBeFocused();
  });
}

test('gives the focus to the glow list after Remove glow, and to Add glow once no glow is left', async () => {
  launched = await launch();
  const { page } = launched;
  await addRectangle(page);
  const before = await firstSlideLayers(page);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Mesh' }).check();
  const dots = panel(page).getByRole('group', { name: 'Glow positions' }).getByRole('button');
  const remove = panel(page).getByRole('button', { name: 'Remove glow' });
  for (let left = await dots.count(); left > 1; left -= 1) {
    await remove.focus();
    await page.keyboard.press('Enter');
    await expect(dots.first()).toBeFocused();
  }
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(panel(page).getByRole('button', { name: 'Add glow' })).toBeFocused();
  await page.keyboard.press('Delete');
  expect(await firstSlideLayers(page)).toEqual(before);
});

test('keeps the focus in the section when undo takes back the glow or the panorama note that holds it', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 1);
  await addRectangle(page);
  const before = await firstSlideLayers(page);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Mesh' }).check();
  const dots = panel(page).getByRole('group', { name: 'Glow positions' }).getByRole('button');
  const count = await dots.count();
  await panel(page).getByRole('button', { name: 'Add glow' }).focus();
  await page.keyboard.press('Enter');
  await expect(dots.nth(count)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(dots).toHaveCount(count);
  await expect(dots.nth(count - 1)).toBeFocused();

  await page.getByTestId('slide-caption').nth(1).click({ modifiers: ['Shift'] });
  await panel(page).getByRole('radio', { name: 'Panorama' }).check();
  await panel(page).getByRole('button', { name: 'Remove from panorama' }).focus();
  await holdKey(page, 'Enter');
  await page.keyboard.press('Enter');
  await expect(panel(page)).toBeFocused();
  await expect(panel(page).getByRole('radio', { name: 'Panorama' })).not.toBeChecked();
  await page.keyboard.press('Delete');
  expect(await firstSlideLayers(page)).toEqual(before);
});

test('still deletes nothing on the slide with Delete on Add glow after the window lost the focus and got it back', async () => {
  launched = await launch();
  const { page } = launched;
  await addRectangle(page);
  const before = await firstSlideLayers(page);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Mesh' }).check();
  const dots = panel(page).getByRole('group', { name: 'Glow positions' }).getByRole('button');
  while ((await dots.count()) > 1) await panel(page).getByRole('button', { name: 'Remove glow' }).click();
  await dots.first().focus();
  await page.keyboard.down('Delete');
  const add = panel(page).getByRole('button', { name: 'Add glow' });
  await expect(add).toBeFocused();
  // The test tools keep the page focused, so this sends the events of a window switch: the element stays the active one.
  await add.evaluate((node) => {
    node.dispatchEvent(new FocusEvent('blur'));
    window.dispatchEvent(new FocusEvent('blur'));
    window.dispatchEvent(new FocusEvent('focus'));
    node.dispatchEvent(new FocusEvent('focus'));
  });
  await page.keyboard.up('Delete');
  await page.keyboard.press('Delete');
  expect(await firstSlideLayers(page)).toEqual(before);
  // The key let go elsewhere is not held any more: Enter, pressed and repeated, works as on any button.
  await page.keyboard.press('Enter');
  await expect(dots).toHaveCount(1);
});

test('gives the focus to the Image style when undo takes away the only image and its controls', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  await panel(page).getByRole('radio', { name: 'Image' }).check();
  await panel(page).getByTestId('background-image-file').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from(tinyPng, 'base64') });
  const images = panel(page).getByRole('group', { name: 'Library images' }).getByRole('button');
  await expect(images).toHaveCount(1);
  await images.first().focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(images).toHaveCount(0);
  await expect(panel(page).getByRole('radio', { name: 'Image' })).toBeFocused();
});

const step = async (id: 'edit.undo' | 'edit.redo', how: 'key' | 'menu'): Promise<void> => {
  if (how === 'key') await launched?.page.keyboard.press(id === 'edit.undo' ? 'ControlOrMeta+z' : 'ControlOrMeta+Shift+z');
  else
    await launched?.app.evaluate(({ Menu }, item) => {
      Menu.getApplicationMenu()?.getMenuItemById(item)?.click();
    }, id);
};

for (const how of ['key', 'menu'] as const) {
  for (const key of ['Delete', 'ArrowRight']) {
    test(`leaves the selected layer alone when ${key} follows a removed glow and its undo and redo by ${how}`, async () => {
      launched = await launch();
      const { page } = launched;
      await addRectangle(page);
      const before = await firstSlideLayers(page);
      await open(page);
      await panel(page).getByRole('radio', { name: 'Mesh' }).check();
      const dots = panel(page).getByRole('group', { name: 'Glow positions' }).getByRole('button');
      while ((await dots.count()) > 1) await panel(page).getByRole('button', { name: 'Remove glow' }).click();
      await dots.first().focus();
      await page.keyboard.press('Delete');
      for (const [id, glows] of [['edit.undo', 1], ['edit.redo', 0]] as const) {
        await step(id, how);
        await expect(dots).toHaveCount(glows);
        await expect(panel(page).getByRole('button', { name: 'Add glow' })).toBeFocused();
        await page.keyboard.press(key);
        expect(await firstSlideLayers(page)).toEqual(before);
      }
    });
  }
}

// Leaves the focus on Add glow, with the shapes on the slide as they are.
const removeLastGlow = async (page: Page): Promise<void> => {
  await open(page);
  await panel(page).getByRole('radio', { name: 'Mesh' }).check();
  const dots = panel(page).getByRole('group', { name: 'Glow positions' }).getByRole('button');
  while ((await dots.count()) > 1) await panel(page).getByRole('button', { name: 'Remove glow' }).click();
  await dots.first().focus();
  await page.keyboard.press('Delete');
  await expect(panel(page).getByRole('button', { name: 'Add glow' })).toBeFocused();
};

for (const [name, edit] of [['Hide', 'ControlOrMeta+Shift+h'], ['Send to back', 'ControlOrMeta+[']] as const) {
  test(`leaves the selected layer alone when an arrow and Delete follow a removed glow and ${name}`, async () => {
    launched = await launch();
    const { page } = launched;
    await addRectangle(page);
    await addRectangle(page);
    const before = await firstSlideLayers(page);
    await removeLastGlow(page);
    await page.keyboard.press(edit);
    const edited = await firstSlideLayers(page);
    expect(edited).not.toEqual(before);
    for (const key of ['ArrowRight', 'Delete']) {
      await page.keyboard.press(key);
      expect(await firstSlideLayers(page)).toEqual(edited);
    }
  });
}

test('lets Delete remove the copy that Duplicate selects after a removed glow, also when an undo came before', async () => {
  launched = await launch();
  const { page } = launched;
  await addRectangle(page);
  const before = await firstSlideLayers(page);
  await addRectangle(page);
  await step('edit.undo', 'key');
  await expect.poll(() => firstSlideLayers(page)).toEqual(before);
  await removeLastGlow(page);
  await page.keyboard.press('ControlOrMeta+d');
  expect(await firstSlideLayers(page)).toHaveLength(2);
  await expect(panel(page).getByRole('button', { name: 'Add glow' })).toBeFocused();
  await page.keyboard.press('Delete');
  expect(await firstSlideLayers(page)).toEqual(before);
});

test('lets Delete remove every layer after a removed glow and Select All, also when all were selected already', async () => {
  launched = await launch();
  const { page } = launched;
  await addRectangle(page);
  await removeLastGlow(page);
  await page.keyboard.press('ControlOrMeta+a');
  await expect(panel(page).getByRole('button', { name: 'Add glow' })).toBeFocused();
  await page.keyboard.press('Delete');
  expect(await firstSlideLayers(page)).toEqual([]);
});

test('leaves a layer that redo brings back selected alone when Delete follows on the style choice', async () => {
  launched = await launch();
  const { page } = launched;
  await addRectangle(page);
  const before = await firstSlideLayers(page);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Mesh' }).check();
  await panel(page).getByRole('group', { name: 'Glow positions' }).getByRole('button').first().focus();
  await step('edit.undo', 'key');
  await expect(panel(page).getByRole('radio', { name: 'Mesh' })).toBeFocused();
  await step('edit.undo', 'key');
  await expect.poll(() => firstSlideLayers(page)).toEqual([]);
  await step('edit.redo', 'key');
  await expect.poll(() => firstSlideLayers(page)).toEqual(before);
  await page.keyboard.press('Delete');
  expect(await firstSlideLayers(page)).toEqual(before);
});

test('lets the arrows change the style after undo gives its choice the focus, and leaves the slide alone', async () => {
  launched = await launch();
  const { page } = launched;
  await addRectangle(page);
  const before = await firstSlideLayers(page);
  await open(page);
  const style = (name: string) => panel(page).getByRole('radio', { name, exact: true });
  for (const [name, item, next] of [['Mesh', '.glow-dot', 'Image'], ['Gradient', '.stop-handle', 'Mesh']] as const) {
    await style(name).check();
    await panel(page).locator(item).first().focus();
    await step('edit.undo', 'key');
    await expect(style(name)).toBeFocused();
    await expect(style(name)).not.toBeChecked();
    await page.keyboard.press('Delete');
    expect(await firstSlideLayers(page)).toEqual(before);
    await page.keyboard.press('ArrowRight');
    await expect(style(next)).toBeFocused();
    await expect(style(next)).toBeChecked();
    expect(await firstSlideLayers(page)).toEqual(before);
    await style('Solid').check();
  }
});

test('lets Delete remove the selected layer again once the focus has left Add glow and come back', async () => {
  launched = await launch();
  const { page } = launched;
  await addRectangle(page);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Mesh' }).check();
  const dots = panel(page).getByRole('group', { name: 'Glow positions' }).getByRole('button');
  while ((await dots.count()) > 1) await panel(page).getByRole('button', { name: 'Remove glow' }).click();
  await dots.first().focus();
  await page.keyboard.press('Delete');
  await expect(panel(page).getByRole('button', { name: 'Add glow' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(panel(page).getByRole('button', { name: 'Add glow' })).toBeFocused();
  await page.keyboard.press('Delete');
  expect(await firstSlideLayers(page)).toEqual([]);
});

test('removes one glow or stop for one held key and adds none, and keeps the focus on an add button at its limit', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await panel(page).getByRole('radio', { name: 'Mesh' }).check();
  const dots = panel(page).getByRole('group', { name: 'Glow positions' }).getByRole('button');
  const add = panel(page).getByRole('button', { name: 'Add glow' });
  while ((await dots.count()) < 5) await add.click();
  await expect(add).toBeDisabled();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(dots).toHaveCount(4);
  await add.focus();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(dots).toHaveCount(5);
  await expect(add).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dots).toHaveCount(5);
  await dots.first().focus();
  await holdKey(page, 'Delete');
  await expect(dots).toHaveCount(4);
  const remove = panel(page).getByRole('button', { name: 'Remove glow' });
  for (const left of [3, 2, 1, 0]) {
    await remove.focus();
    await holdKey(page, 'Enter');
    await expect(dots).toHaveCount(left);
  }
  await expect(add).toBeFocused();

  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  const stops = panel(page).getByRole('group', { name: 'Colour stops' }).getByRole('slider');
  const addStop = panel(page).getByRole('button', { name: 'Add stop' });
  while ((await stops.count()) < 5) await addStop.click();
  await stops.first().focus();
  await holdKey(page, 'Delete');
  await expect(stops).toHaveCount(4);
  await panel(page).getByRole('button', { name: 'Remove stop' }).focus();
  await holdKey(page, 'Enter');
  await expect(stops).toHaveCount(3);
  // The arrows keep repeating on the stop that took the focus.
  const at = Number(await stops.last().getAttribute('aria-valuenow'));
  await stops.last().focus();
  await holdKey(page, 'ArrowLeft');
  await expect(stops.last()).toHaveAttribute('aria-valuenow', String(at - 4));
});

test('gives the focus of a removed stop to the next stop, and to the previous one after the last', async () => {
  launched = await launch();
  const { page } = launched;
  await addRectangle(page);
  const before = await firstSlideLayers(page);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  const stop = (number: number) => panel(page).getByRole('slider', { name: `Stop ${String(number)}`, exact: true });
  const add = panel(page).getByRole('button', { name: 'Add stop' });
  await add.click();
  await add.click();
  await stop(2).focus();
  await pauseClock(page);
  await page.keyboard.press('Delete');
  await expect(stop(2)).toBeFocused();
  await expect(stop(2)).toHaveAttribute('aria-valuenow', '50');
  await stop(3).focus();
  await page.keyboard.press('Delete');
  await expect(stop(2)).toBeFocused();
  await page.keyboard.press('Delete');
  await expect(stop(2)).toBeFocused();
  expect(await firstSlideLayers(page)).toEqual(before);
});

test('keeps a position typed for a stop or a glow on it when the pointer then adds a stop or takes another one', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  await panel(page).getByRole('button', { name: 'Add stop' }).click();
  const bar = panel(page).getByRole('group', { name: 'Colour stops' });
  const stops = async () => {
    const fill = await fillOf(page);
    return fill?.type === 'gradient' ? fill.stops.map((stop) => stop.position) : [];
  };
  const position = panel(page).getByRole('spinbutton', { name: 'Stop 3 position' });
  await position.fill('40');
  await bar.scrollIntoViewIfNeeded();
  const box = await stillBox(page, bar);
  await page.mouse.click(box.x + box.width * 0.9, box.y + box.height / 2);
  await expect(panel(page).getByRole('slider', { name: 'Stop 4' })).toBeFocused();
  const [first, second, third, added] = await stops();
  expect([first, second, third]).toEqual([0, 1, 0.4]);
  expect(added).toBeCloseTo(0.9, 1);

  await panel(page).getByRole('slider', { name: 'Stop 3' }).focus();
  await position.fill('60');
  await panel(page).getByRole('slider', { name: 'Stop 4' }).click();
  expect((await stops()).slice(0, 3)).toEqual([0, 1, 0.6]);
  expect((await stops())[3]).toBeCloseTo(0.9, 1);

  await panel(page).getByRole('radio', { name: 'Mesh' }).check();
  const dots = panel(page).getByRole('group', { name: 'Glow positions' }).getByRole('button');
  await panel(page).getByRole('button', { name: 'Add glow' }).click();
  await dots.first().focus();
  const glows = async () => {
    const fill = await fillOf(page);
    return fill?.type === 'mesh' ? fill.glows.map((glow) => glow.x) : [];
  };
  const rest = (await glows()).slice(1);
  await panel(page).getByRole('spinbutton', { name: 'Glow X' }).fill('33');
  await dots.nth(1).click();
  expect(await glows()).toEqual([0.33, ...rest]);
});

test('commits a typed stop position when the bar is clicked with no room for another stop', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  const add = panel(page).getByRole('button', { name: 'Add stop' });
  for (let count = 2; count < 16; count += 1) await add.click();
  await expect(add).toBeDisabled();
  const bar = panel(page).getByRole('group', { name: 'Colour stops' });
  const position = panel(page).getByRole('spinbutton', { name: 'Stop 16 position' });
  await position.fill('97');
  await bar.scrollIntoViewIfNeeded();
  const box = await stillBox(page, bar);
  // The first point of the bar that no handle covers.
  const bare = await bar.evaluate((node) => {
    const area = node.getBoundingClientRect();
    for (let x = area.left + 1; x < area.right; x += 1) if (document.elementFromPoint(x, area.top + area.height / 2) === node) return x;
    return null;
  });
  if (bare === null) throw new Error('no bare part of the bar');
  await page.mouse.click(bare, box.y + box.height / 2);
  await expect(position).not.toBeFocused();
  const fill = await fillOf(page);
  expect(fill?.type === 'gradient' && fill.stops).toHaveLength(16);
  expect(fill?.type === 'gradient' && fill.stops[15]?.position).toBe(0.97);
});

test('adds a stop where the bar is clicked and moves a stop by dragging, one undo step per drag', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  const bar = panel(page).getByRole('group', { name: 'Colour stops' });
  await bar.scrollIntoViewIfNeeded();
  const box = await stillBox(page, bar);
  await page.mouse.click(box.x + box.width * 0.25, box.y + box.height / 2);
  const added = await fillOf(page);
  expect(added?.type === 'gradient' && added.stops[2]?.position).toBeCloseTo(0.25, 1);
  const handle = panel(page).getByRole('slider', { name: 'Stop 3' });
  await expect(handle).toBeFocused();
  const start = await stillBox(page, handle);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  for (const fraction of [0.4, 0.55, 0.7]) await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2);
  await page.mouse.up();
  const moved = await fillOf(page);
  expect(moved?.type === 'gradient' && moved.stops[2]?.position).toBeCloseTo(0.7, 1);
  await undo(page).click();
  const back = await fillOf(page);
  expect(back?.type === 'gradient' && back.stops[2]?.position).toBeCloseTo(0.25, 1);
});

test('moves a mesh glow with the pad by pointer and arrow keys, and adds glows that do not cover each other', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await panel(page).getByRole('radio', { name: 'Mesh' }).check();
  const pad = panel(page).getByRole('group', { name: 'Glow positions' });
  await pad.scrollIntoViewIfNeeded();
  const box = await stillBox(page, pad);
  const dot = pad.getByRole('button', { name: /^Glow 1,/ });
  const start = await stillBox(page, dot);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  for (const fraction of [0.5, 0.6, 0.7]) await page.mouse.move(box.x + box.width * fraction, box.y + box.height * fraction);
  await page.mouse.up();
  const dragged = await fillOf(page);
  expect(dragged?.type === 'mesh' && dragged.glows[0]?.x).toBeCloseTo(0.7, 1);
  expect(dragged?.type === 'mesh' && dragged.glows[0]?.y).toBeCloseTo(0.7, 1);
  await expect(undo(page)).toHaveAccessibleName('Undo Background change');
  await dot.focus();
  await pauseClock(page);
  for (const key of ['ArrowUp', 'ArrowLeft', 'ArrowLeft']) await page.keyboard.press(key);
  const before = dragged?.type === 'mesh' ? dragged.glows[0] : undefined;
  await expect.poll(async () => {
    const keyed = await fillOf(page);
    return keyed?.type === 'mesh' ? [keyed.glows[0]?.x, keyed.glows[0]?.y] : [];
  }).toEqual([Number(((before?.x ?? 0) - 0.02).toFixed(2)), Number(((before?.y ?? 0) - 0.01).toFixed(2))]);
  await undo(page).click();
  expect(await fillOf(page)).toEqual(dragged);
  await page.clock.resume();
  await panel(page).getByRole('button', { name: 'Add glow' }).click();
  await expect(announcement(page)).toHaveText('Glow added.');
  const two = await fillOf(page);
  const [first, second] = two?.type === 'mesh' ? two.glows : [];
  expect(second).toBeDefined();
  expect([second?.x, second?.y]).not.toEqual([first?.x, first?.y]);
});

test('sets an image from the library as the background with blur, and shows plainly when that image is deleted', async () => {
  launched = await launch();
  const { page } = launched;
  const { assets } = await addPictures(page, [{ width: 600, height: 1200, colour: '#2F6FED', detail: 0, name: 'Sky.png' }]);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Image' }).check();
  // Choosing the style alone changes nothing until an image is picked.
  expect(await backgrounds(page)).toEqual([white]);
  await panel(page).getByRole('group', { name: 'Library images' }).getByRole('button').first().click();
  expect(await fillOf(page)).toMatchObject({ type: 'image', asset: assets[0]?.sha256, blur: 0 });
  await expect(announcement(page)).toHaveText('Image 600 × 1200 set as the background.');
  const blur = panel(page).getByRole('spinbutton', { name: 'Blur' });
  await blur.fill('24');
  await blur.press('Enter');
  expect(await fillOf(page)).toMatchObject({ type: 'image', blur: 24 });
  await undo(page).click();
  expect(await fillOf(page)).toMatchObject({ type: 'image', blur: 0 });

  await page.getByRole('tab', { name: 'Uploads' }).click();
  await page.getByRole('button', { name: 'Delete image', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('the background');
  await dialog.getByRole('button', { name: 'Delete image' }).click();
  expect(await backgrounds(page)).toEqual([white]);
  await open(page);
  await expect(panel(page).getByRole('status')).toHaveText(/deleted from the library, so the background is plain white/);
});

test('speaks of one slide when All slides is picked in a size group that holds only one', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await panel(page).getByRole('radio', { name: 'All slides' }).check();
  await expect(panel(page).getByText('Changes go to the only slide of this size.')).toBeVisible();
  await expect(announcement(page)).toHaveText('Background applied to the only slide of this size.');
});

test('applies the background to every slide of the size group as one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 2);
  await open(page);
  await panel(page).getByRole('group', { name: 'Presets' }).getByRole('button', { name: 'Halo' }).click();
  await panel(page).getByRole('radio', { name: 'All slides' }).check();
  const [first, ...rest] = await backgrounds(page);
  expect(rest).toEqual([first, first]);
  await expect(announcement(page)).toHaveText('Background applied to all 3 slides.');
  // While All slides is on, an edit goes to every slide.
  await panel(page).getByRole('radio', { name: 'Solid' }).check();
  expect(new Set((await backgrounds(page)).map((background) => JSON.stringify(background))).size).toBe(1);
  await undo(page).click();
  await undo(page).click();
  expect((await backgrounds(page)).slice(1)).toEqual([white, white]);
});

const edgeColumns = (page: Page, index: number) =>
  page.locator('canvas.slide-canvas').nth(index).evaluate((node) => {
    const canvas = node as HTMLCanvasElement;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const column = (x: number): number[] => [...(context?.getImageData(x, 0, 1, canvas.height).data ?? [])];
    return { left: column(0), right: column(canvas.width - 1), width: canvas.width };
  });

test('makes a panorama across three picked slides that joins at the seams, edits it as one, removes a slide and refuses a gap', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 3);
  for (let step = 0; step < 6; step += 1) await page.getByRole('button', { name: 'Zoom out' }).click();
  await open(page);
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  const angle = panel(page).getByRole('spinbutton', { name: 'Angle' });
  await angle.fill('90');
  await angle.press('Enter');
  const captions = page.getByTestId('slide-caption');
  await captions.nth(0).click();
  await captions.nth(2).click({ modifiers: ['Shift'] });
  await expect(page.locator('[role="option"][aria-selected="true"]')).toHaveCount(3);
  await panel(page).getByRole('radio', { name: 'Panorama' }).check();
  await expect(announcement(page)).toHaveText('Panorama made across 3 slides.');
  const made = await project(page);
  expect(made.panoramas).toHaveLength(1);
  expect(made.slides.slice(0, 3).map((slide) => slide.background)).toEqual(Array.from({ length: 3 }, () => ({ type: 'panorama', panoramaId: made.panoramas[0]?.id })));
  expect(made.slides[3]?.background).toEqual(white);
  await expect(panel(page).getByText('This slide shares one panorama with 3 slides.', { exact: false })).toBeVisible();
  await expect(undo(page)).toHaveAccessibleName('Undo Make panorama');

  // A gradient across the strip changes slowly from column to column; a slide drawn on its own would jump back to the first colour.
  await expect.poll(async () => {
    const strips = await Promise.all([0, 1, 2].map((index) => edgeColumns(page, index)));
    let largest = 0;
    for (const [left, right] of [[strips[0], strips[1]], [strips[1], strips[2]]] as const) {
      left?.right.forEach((value, i) => {
        largest = Math.max(largest, Math.abs(value - (right?.left[i] ?? 0)));
      });
    }
    return largest;
  }).toBeLessThanOrEqual(4);

  // An edit while the panorama is shown changes the shared fill.
  await panel(page).getByRole('radio', { name: 'Radial' }).check();
  expect((await project(page)).panoramas[0]?.background).toMatchObject({ kind: 'radial' });
  await panel(page).getByRole('button', { name: 'Remove from panorama' }).click();
  await expect(announcement(page)).toHaveText('This slide now has its own background.');
  const left = await project(page);
  expect(left.slides[0]?.background).toMatchObject({ type: 'gradient', kind: 'radial' });
  expect(left.slides.slice(1, 3).every((slide) => slide.background.type === 'panorama')).toBe(true);
  await undo(page).click();
  await undo(page).click();
  await undo(page).click();
  expect((await project(page)).panoramas).toEqual([]);

  await captions.nth(0).click();
  await captions.nth(2).click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
  await panel(page).getByRole('radio', { name: 'Panorama' }).click();
  await expect(panel(page).getByText('The picked slides have a gap', { exact: false })).toBeVisible();
  await expect(panel(page).getByRole('radio', { name: 'Panorama' })).not.toBeChecked();
  expect((await project(page)).panoramas).toEqual([]);
});

test('changes no slide while the arrow keys move through the targets, and acts once on Enter or Space', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 3);
  await (await editorStore(page)).evaluate((store) => {
    store.getState().project.slides.forEach(({ id }, index) => {
      store.dispatch({ type: 'setSlideBackground', slideId: id, background: { type: 'solid', colour: ['#AA0000', '#00AA00', '#0000AA', '#AAAA00'][index] ?? '' } });
    });
  });
  await open(page);
  const captions = page.getByTestId('slide-caption');
  await captions.nth(1).click();
  await captions.nth(2).click({ modifiers: ['Shift'] });
  const target = (name: string) => panel(page).getByRole('toolbar', { name: 'Apply to' }).getByRole('radio', { name });
  const before = await project(page);
  const said = await recordSpoken(page);

  // One tab stop, on the target in force.
  await panel(page).getByRole('searchbox', { name: 'Search presets' }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(target('2 slides')).toBeFocused();
  for (const [key, reached] of [['ArrowRight', 'All slides'], ['ArrowRight', 'Panorama'], ['ArrowRight', '2 slides'], ['ArrowLeft', 'Panorama'], ['ArrowUp', 'All slides'], ['ArrowDown', 'Panorama'], ['Home', '2 slides'], ['End', 'Panorama']] as const) {
    await page.keyboard.press(key);
    await expect(target(reached), key).toBeFocused();
    expect(await project(page), key).toEqual(before);
    await expect(target('2 slides'), key).toBeChecked();
  }
  await page.keyboard.press('Tab');
  await expect(panel(page).getByRole('searchbox', { name: 'Search presets' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(target('2 slides')).toBeFocused();
  await settle(page);
  expect(await said()).toEqual([]);

  await page.keyboard.press('End');
  await holdKey(page, 'Enter');
  await expect(target('Panorama')).toBeChecked();
  await expect(target('Panorama')).toBeFocused();
  await expect(announcement(page)).toHaveText('Panorama made across 2 slides.');
  expect((await backgrounds(page)).map(({ type }) => type)).toEqual(['solid', 'panorama', 'panorama', 'solid']);
  await undo(page).click();
  expect(await project(page)).toEqual(before);

  await target('2 slides').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await expect(target('All slides')).toBeChecked();
  await expect(announcement(page)).toHaveText('Background applied to all 4 slides.');
  expect(new Set((await backgrounds(page)).map((background) => JSON.stringify(background))).size).toBe(1);
  await undo(page).click();
  expect(await project(page)).toEqual(before);
  expect((await said()).filter((text) => text.startsWith('Panorama') || text.startsWith('Background applied'))).toHaveLength(2);
});

// What the refusal tells a keyboard user to press in the strip, from states where part of it alone would do nothing or do harm.
for (const { state, current, also, layer, reason, keys, joined } of [
  { state: 'the last slide current', current: 3, also: null, layer: false, reason: 'A panorama needs two or more slides', keys: ['Escape', 'Shift+ArrowRight', 'Shift+ArrowLeft'], joined: [2, 3] },
  { state: 'a layer selected', current: 1, also: null, layer: true, reason: 'A panorama needs two or more slides', keys: ['Escape', 'Shift+ArrowRight'], joined: [1, 2] },
  { state: 'a gap between the picked slides', current: 0, also: 2, layer: false, reason: 'The picked slides have a gap', keys: ['Escape', 'ArrowRight', 'Shift+ArrowLeft'], joined: [2, 3] },
  { state: 'a gap between the picked slides and a layer selected', current: 0, also: 2, layer: true, reason: 'The picked slides have a gap', keys: ['Escape', 'ArrowLeft', 'Shift+ArrowLeft'], joined: [0, 1] },
])
  test(`makes a panorama by the keys that its refusal names, with ${state}`, async () => {
    launched = await launch();
    const { page } = launched;
    await addSlides(page, 3);
    // Small enough that the names of all four slides are in view on every window.
    for (let step = 0; step < 10; step += 1) await page.getByRole('button', { name: 'Zoom out' }).click();
    const captions = page.getByTestId('slide-caption');
    await captions.nth(current).click();
    if (also !== null) await captions.nth(also).click({ modifiers: ['ControlOrMeta'] });
    if (layer) await addRectangle(page);
    await open(page);
    const before = await project(page);
    const target = (name: string) => panel(page).getByRole('radio', { name });
    const tabTo = async (key: 'Tab' | 'Shift+Tab', reached: () => Promise<boolean>): Promise<void> => {
      for (let press = 0; press < 60 && !(await reached()); press += 1) await page.keyboard.press(key);
      expect(await reached(), key).toBe(true);
    };

    await target('Panorama').focus();
    await page.keyboard.press('Enter');
    await expect(announcement(page)).toContainText(reason);
    const text = (await announcement(page).textContent()) ?? '';
    expect(text).toContain('Shift-click');
    for (const name of ['Escape', 'Shift+Left', 'Shift+Right Arrow']) expect(text).toContain(name);

    await tabTo('Tab', () => page.evaluate(() => document.activeElement?.matches('[role="listbox"] [role="option"]:has(.slide-caption)') ?? false));
    const note = panel(page).locator('[data-kind="refused"]');
    for (const key of keys) {
      // The steps stay in view until the picked slides can make a panorama.
      await expect(note, `before ${key}`).toContainText('Shift+Left or Shift+Right Arrow');
      await page.keyboard.press(key);
    }
    await expect(note).toBeHidden();
    expect(await project(page)).toEqual(before);
    await tabTo('Shift+Tab', () => target('2 slides').evaluate((node) => node === document.activeElement));
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(announcement(page)).toHaveText('Panorama made across 2 slides.');
    expect((await backgrounds(page)).flatMap(({ type }, index) => (type === 'panorama' ? [index] : []))).toEqual(joined);
    expect((await project(page)).slides.map(({ layers }) => layers)).toEqual(before.slides.map(({ layers }) => layers));
  });

test('asks for a second slide when a panorama is refused with one slide only, then says how to pick both', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  const note = panel(page).locator('[data-kind="refused"]');
  await panel(page).getByRole('radio', { name: 'Panorama' }).click();
  const text = 'A panorama needs two or more slides. Add a slide first.';
  await expect(announcement(page)).toHaveText(text);
  await expect(note).toHaveText(text);
  await addSlides(page, 1);
  await expect(note).toContainText('Shift+Left or Shift+Right Arrow');
});

test('takes the refusal of a panorama away when another target is chosen, the present one is chosen again or the section is left', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 1);
  await open(page);
  const target = (name: string) => panel(page).getByRole('radio', { name });
  const note = panel(page).locator('[data-kind="refused"]');
  const leave = async (): Promise<void> => {
    await page.getByRole('tab', { name: 'Elements' }).click();
    await open(page);
  };
  // The second press on All slides finds it chosen.
  for (const clear of [() => target('This slide').click(), () => target('All slides').click(), () => target('All slides').click(), leave]) {
    await target('Panorama').click();
    await expect(note).toBeVisible();
    await clear();
    await expect(note).toBeHidden();
  }
});

test('leaves the refusal of a panorama behind when the size group changes', async () => {
  launched = await launch();
  const { page } = launched;
  await (await editorStore(page)).evaluate((store) => {
    const phone = store.getState().project.sizeGroups[0];
    if (!phone) return;
    store.dispatch({ type: 'addSizeGroup', group: { label: 'Tablet', designSpace: phone.designSpace, targetSizeIds: phone.targetSizeIds }, slideName: 'Tablet 1' });
    store.dispatch({ type: 'setSizeGroup', groupId: phone.id });
  });
  await open(page);
  const note = panel(page).locator('[data-kind="refused"]');
  await panel(page).getByRole('radio', { name: 'Panorama' }).click();
  await expect(note).toBeVisible();
  const size = page.getByRole('button', { name: /^Size group:/ });
  await size.click();
  await page.getByRole('menuitemradio', { name: 'Tablet' }).click();
  await expect(size).toHaveAccessibleName('Size group: Tablet');
  await expect(note).toBeHidden();
});

test('says a refused panorama once for one press of Enter, however long it is held', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await addSlides(page, 1);
  await open(page);
  await page.clock.runFor(1000);
  const panorama = panel(page).getByRole('radio', { name: 'Panorama' });
  await panorama.focus();
  const said = await recordSpoken(page);
  await page.keyboard.down('Enter');
  // Each repeat comes after the text before it was written, so none is dropped from the queue.
  for (let repeat = 0; repeat < 3; repeat += 1) {
    await page.clock.runFor(1000);
    await page.keyboard.down('Enter');
  }
  await page.keyboard.up('Enter');
  await page.clock.runFor(1000);
  expect(await said()).toHaveLength(1);
  await page.keyboard.press('Enter');
  await page.clock.runFor(1000);
  expect(await said()).toHaveLength(2);
});

test('names the toolbar by its visible label and the choices in it by what they are, with the keys that work', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await expect(page.getByRole('region', { name: 'Apply to' })).toHaveCount(0);
  const choice = panel(page).getByRole('toolbar', { name: 'Apply to', exact: true }).getByRole('radiogroup', { name: 'Slides to change', exact: true });
  await expect(choice).toHaveAccessibleDescription('Arrow keys move between the choices. Enter or Space chooses one.');
  await expect(choice.getByRole('radio')).toHaveText(['This slide', 'All slides', 'Panorama']);
});

test('says once that a chosen file is the background, or that it was not added', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Image' }).check();
  await page.clock.runFor(1000);
  await expect(announcement(page)).toHaveText('Pick an image from the library.');
  const said = await recordSpoken(page);
  const file = panel(page).getByTestId('background-image-file');
  await file.setInputFiles({ name: 'back.png', mimeType: 'image/png', buffer: Buffer.from(tinyPng, 'base64') });
  await expect(undo(page)).toHaveAccessibleName('Undo Background change');
  await page.clock.runFor(1000);
  expect(await said()).toEqual(['back.png set as the background.']);
  await file.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a picture') });
  await expect
    .poll(async () => {
      await page.clock.runFor(1000);
      return (await said()).length;
    })
    .toBeGreaterThan(1);
  // Long enough for every text that still waits, so a second one about this file is heard too.
  await page.clock.runFor(5000);
  expect(await said()).toEqual(['back.png set as the background.', '1 file was not added']);
});

test('shows a mixed state for picked slides with different backgrounds and still applies a change to all of them', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 1);
  await (await editorStore(page)).evaluate((store) => {
    const second = store.getState().project.slides[1];
    const stops = [{ colour: '#123456', position: 0 }, { colour: '#FFFFFF', position: 1 }];
    if (second) store.dispatch({ type: 'setSlideBackground', slideId: second.id, background: { type: 'gradient', kind: 'linear', angle: 90, stops } });
  });
  await open(page);
  const captions = page.getByTestId('slide-caption');
  await captions.nth(0).click();
  await captions.nth(1).click({ modifiers: ['Shift'] });
  await expect(panel(page).getByText('The 2 picked slides have different backgrounds.', { exact: false })).toBeVisible();
  await expect(panel(page).getByRole('radio', { name: 'Solid' })).not.toBeChecked();
  await expect(panel(page).getByRole('radio', { name: '2 slides' })).toBeChecked();
  await panel(page).getByRole('group', { name: 'Presets' }).getByRole('button', { name: 'Meadow' }).click();
  const [first, second] = await backgrounds(page);
  expect(second).toEqual(first);
  await expect(panel(page).getByText('different backgrounds', { exact: false })).toBeHidden();
});

// Elements wider than the section, or text cut inside its own box; the visually hidden live text is left out, and so is a
// name cut with an ellipsis whose button carries it whole as its title.
const overflowing = (page: Page) =>
  page.evaluate(() => {
    const body = document.querySelector('.section-body')?.getBoundingClientRect();
    if (!body) return ['no section'];
    return [...document.querySelectorAll('.background-panel *')]
      .filter((node) => !node.closest('.visually-hidden') && node.getClientRects().length > 0)
      .filter((node) => {
        const box = node.getBoundingClientRect();
        const named = getComputedStyle(node).textOverflow === 'ellipsis' && node.closest('[title]')?.getAttribute('title') === node.textContent;
        const cut = node instanceof HTMLElement && !(node instanceof HTMLInputElement) && node.children.length === 0 && !named && node.scrollWidth > node.clientWidth + 1;
        return box.left < body.left - 0.5 || box.right > body.right + 0.5 || cut;
      })
      .map((node) => `${node.tagName.toLowerCase()}.${node.className} ${node.textContent}`.slice(0, 80));
  });

// The values of number fields that are wider than the room their field gives them.
const cutValues = (page: Page) =>
  panel(page)
    .locator('.number-input')
    .evaluateAll((inputs) => inputs.filter((input) => input.scrollWidth > input.clientWidth).map((input) => `${input.ariaLabel ?? ''} ${(input as HTMLInputElement).value}`));

const everyStyle = async (page: Page, label: string): Promise<void> => {
  for (const theme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const style of ['Solid', 'Gradient', 'Mesh', 'Image', 'Pattern']) {
      await panel(page).getByRole('radio', { name: style, exact: true }).check();
      await settle(page);
      expect(await overflowing(page), `${label}, ${theme}, ${style}`).toEqual([]);
      expect(await cutValues(page), `${label}, ${theme}, ${style}`).toEqual([]);
    }
  }
};

const windows = [
  { name: 'a 1100 by 700 window', area: undefined },
  { name: 'a 1024 by 768 work area', area: '0,0,1024,768' },
] as const;
for (const { name, area } of windows) {
  test(`fits every style in the section without overflow at ${name}, in dark and light`, async () => {
    launched = await launch(
      area === undefined ? [] : ['--force-device-scale-factor=1'],
      undefined,
      area === undefined ? {} : { preload: join(import.meta.dirname, 'work-area.js'), env: { FRAMEQUILT_WORK_AREA: area } },
    );
    const { app, page } = launched;
    if (area === undefined) {
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.setSize(1100, 700);
      });
    }
    await addPictures(page, [{ width: 600, height: 1200, colour: '#2F6FED', detail: 0, name: 'A long picture name that runs on and on.png' }]);
    await addSlides(page, 2);
    await open(page);
    await everyStyle(page, name);
    // The notes for a panorama and for a mixed pick are the longest lines the section shows.
    const captions = page.getByTestId('slide-caption');
    await captions.nth(0).click();
    await captions.nth(2).click({ modifiers: ['Shift'] });
    await panel(page).getByRole('radio', { name: 'Panorama' }).check();
    expect(await overflowing(page), 'panorama').toEqual([]);
  });
}

for (const { font, suffix } of interfaceFonts) {
  test(`fits every style with text tokens at 110 % and a page 640 px high${suffix}`, async () => {
    launched = await launch();
    const { app, page } = launched;
    await setInterfaceFont(page, font);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(1100, 640);
    });
    await page.evaluate(() => {
      const root = document.documentElement;
      for (const token of ['--text-xs', '--text-sm', '--text-md', '--text-lg']) {
        const size = parseFloat(getComputedStyle(root).getPropertyValue(token));
        root.style.setProperty(token, `${String(size * 1.1)}px`);
      }
    });
    await open(page);
    await everyStyle(page, '110 %');
    const filled: string[] = [];
    for (const style of ['Solid', 'Gradient', 'Radial', 'Mesh', 'Image', 'Pattern']) {
      await panel(page).getByRole('radio', { name: style, exact: true }).check();
      if (style === 'Image') {
        await panel(page).getByTestId('background-image-file').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from(tinyPng, 'base64') });
        await expect(panel(page).getByRole('spinbutton')).not.toHaveCount(1);
      }
      for (const field of await panel(page).getByRole('spinbutton').all()) {
        const [least, greatest] = [await field.getAttribute('aria-valuemin'), await field.getAttribute('aria-valuemax')];
        const longest = [least ?? '', greatest ?? ''].sort((a, b) => b.length - a.length)[0] ?? '';
        await field.fill(longest);
        await field.press('Enter');
        await expect(field).toHaveValue(longest);
        filled.push(`${style}: ${(await field.getAttribute('aria-label')) ?? ''} ${longest}`);
      }
      expect.soft(await cutValues(page), `longest values, ${style}`).toEqual([]);
    }
    expect(filled).toEqual(expect.arrayContaining(['Gradient: Stop 1 position 100', 'Radial: Centre X 100', 'Mesh: Glow X 100', 'Image: Position X 100', 'Pattern: Pattern scale 1000']));
  });
}

// Each action of the section is one step: one undo gives back the project from before it, one redo the project after it.
test('undoes and redoes each target change in one step, also from inside a panorama', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 3);
  for (let step = 0; step < 6; step += 1) await page.getByRole('button', { name: 'Zoom out' }).click();
  await open(page);
  const captions = page.getByTestId('slide-caption');
  const oneStep = async (act: () => Promise<void>) => {
    const before = await project(page);
    await act();
    const after = await project(page);
    expect(after).not.toEqual(before);
    await undo(page).click();
    expect(await project(page)).toEqual(before);
    await page.getByRole('button', { name: /^Redo/ }).click();
    expect(await project(page)).toEqual(after);
  };
  await panel(page).getByRole('group', { name: 'Presets' }).getByRole('button', { name: 'Tide' }).click();
  await captions.nth(0).click();
  await captions.nth(2).click({ modifiers: ['Shift'] });
  await oneStep(() => panel(page).getByRole('radio', { name: 'Panorama' }).check());
  await captions.nth(1).click();
  await oneStep(() => panel(page).getByRole('group', { name: 'Presets' }).getByRole('button', { name: 'Ember' }).click());
  await oneStep(() => panel(page).getByRole('radio', { name: 'Solid' }).check());
  await oneStep(() => panel(page).getByRole('radio', { name: 'All slides' }).check());
  expect((await project(page)).panoramas).toEqual([]);
  await undo(page).click();
  await oneStep(() => panel(page).getByRole('radio', { name: 'This slide' }).check());
});

test('remembers the values of a style for each slide, not for the section', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 1);
  await open(page);
  const captions = page.getByTestId('slide-caption');
  await panel(page).getByRole('group', { name: 'Presets' }).getByRole('button', { name: 'Ember' }).click();
  await panel(page).getByRole('radio', { name: 'Solid' }).check();
  await captions.nth(1).click();
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  expect(await fillOf(page, 1)).toMatchObject({ type: 'gradient', stops: [{ colour: '#FFFFFF' }, {}] });
  await captions.nth(0).click();
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  expect(await fillOf(page, 0)).toMatchObject({ type: 'gradient', stops: [{ colour: '#3A0F2E' }, { colour: '#C2374F' }, { colour: '#F59E57' }] });
});

test('gives every gradient stop handle a target of at least 24 by 24 px', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await panel(page).getByRole('group', { name: 'Presets' }).getByRole('button', { name: 'Ember' }).click();
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  const handles = panel(page).getByRole('group', { name: 'Colour stops' }).getByRole('slider');
  await expect(handles).toHaveCount(3);
  for (const box of await handles.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()))) {
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
  }
});

test('announces the gradient kind and the settled value of a field once per change', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  await panel(page).getByRole('radio', { name: 'Radial' }).check();
  await page.clock.runFor(1000);
  await expect(announcement(page)).toHaveText('Radial gradient.');
  await panel(page).getByRole('radio', { name: 'Linear' }).check();
  const angle = panel(page).getByRole('spinbutton', { name: 'Angle' });
  await angle.focus();
  for (let key = 0; key < 3; key += 1) await page.keyboard.press('ArrowUp');
  await page.clock.runFor(1000);
  await expect(announcement(page)).toHaveText('Angle 183 °');
});

const gapMs = 250;
// A field is read out once it has been still this long.
const settleMs = 600;
// The page's requestAnimationFrame fires every 16 ms of its clock.
const frameMs = 16;

type Written = { text: string; at: number };

// Every non-empty text the live region shows from now on, in order, with the page time it was shown at.
const recordWrites = async (page: Page) => {
  await page.getByTestId('announcement').evaluate((node) => {
    const writes: Written[] = [];
    (window as unknown as { writes: Written[] }).writes = writes;
    new MutationObserver(() => {
      if (node.textContent) writes.push({ text: node.textContent, at: performance.now() });
    }).observe(node, { childList: true, characterData: true, subtree: true });
  });
  return () => page.evaluate(() => [...(window as unknown as { writes: Written[] }).writes]);
};

const recordSpoken = async (page: Page) => {
  const writes = await recordWrites(page);
  return async () => (await writes()).map((written) => written.text);
};

test('speaks the settled value of each field once, even when another field changes before it settles', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  // The style text is written in a later frame; a recording started before it would catch it.
  await page.clock.runFor(1000);
  await expect(announcement(page)).toHaveText('Gradient background.');
  const said = await recordSpoken(page);
  await panel(page).getByRole('spinbutton', { name: 'Angle' }).press('ArrowUp');
  await page.clock.runFor(250);
  await panel(page).getByRole('spinbutton', { name: 'Grain' }).press('ArrowUp');
  // The other field changed while the first one still waited.
  expect(await said()).toEqual([]);
  await page.clock.runFor(2000);
  expect(await said()).toEqual(['Angle 181 °', 'Grain 1 %']);
  // Five quick keys and a drag of 60 frames are one readout each.
  const grain = panel(page).getByRole('spinbutton', { name: 'Grain' });
  await grain.focus();
  for (let key = 0; key < 5; key += 1) await page.keyboard.press('ArrowUp');
  await page.clock.runFor(2000);
  expect(await said()).toEqual(['Angle 181 °', 'Grain 1 %', 'Grain 6 %']);
  await panel(page).getByRole('slider', { name: 'Angle slider' }).evaluate(
    (node) => {
      const input = node as HTMLInputElement;
      const valueProperty = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      let frame = 0;
      const step = (): void => {
        frame += 1;
        valueProperty?.set?.call(input, String(181 + frame));
        input.dispatchEvent(new Event('input', { bubbles: true }));
        if (frame < 60) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    },
  );
  await page.clock.runFor(60 * frameMs + 2000);
  expect(await said()).toEqual(['Angle 181 °', 'Grain 1 %', 'Grain 6 %', 'Angle 241 °']);
  // Leaving the section before a value settles drops its readout; the held clock keeps the click inside the settle time.
  await grain.press('ArrowUp');
  await page.getByRole('tab', { name: 'Layers' }).click();
  await page.clock.runFor(900);
  expect(await said()).toEqual(['Angle 181 °', 'Grain 1 %', 'Grain 6 %', 'Angle 241 °']);
});

test('applies any style to picked slides that hold different backgrounds, each in one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 1);
  await (await editorStore(page)).evaluate((store) => {
    const second = store.getState().project.slides[1];
    const stops = [{ colour: '#123456', position: 0 }, { colour: '#FFFFFF', position: 1 }];
    if (second) store.dispatch({ type: 'setSlideBackground', slideId: second.id, background: { type: 'gradient', kind: 'linear', angle: 90, stops } });
  });
  await open(page);
  const captions = page.getByTestId('slide-caption');
  const pickBoth = async () => {
    await captions.nth(0).click();
    await captions.nth(1).click({ modifiers: ['Shift'] });
    await expect(panel(page).getByText('have different backgrounds', { exact: false })).toBeVisible();
  };
  for (const style of ['Solid', 'Gradient', 'Mesh', 'Pattern']) {
    await pickBoth();
    const before = await project(page);
    await panel(page).getByRole('radio', { name: style, exact: true }).check();
    const [first, second] = await backgrounds(page);
    expect(second).toEqual(first);
    expect(first?.type).toBe(style.toLowerCase());
    await expect(panel(page).getByRole('radio', { name: style, exact: true })).toBeChecked();
    await undo(page).click();
    expect(await project(page)).toEqual(before);
  }
  // Image with an empty library offers the library and changes nothing; with an image, picking it sets both slides.
  await pickBoth();
  const before = await project(page);
  await panel(page).getByRole('radio', { name: 'Image', exact: true }).check();
  await expect(panel(page).getByRole('button', { name: 'Add image' })).toBeVisible();
  expect(await project(page)).toEqual(before);
  const { assets } = await addPictures(page, [{ width: 600, height: 1200, colour: '#2F6FED', detail: 0 }]);
  await panel(page).getByRole('group', { name: 'Library images' }).getByRole('button').first().click();
  const [first, second] = await backgrounds(page);
  expect(first).toMatchObject({ type: 'image', asset: assets[0]?.sha256 });
  expect(second).toEqual(first);
  await undo(page).click();
  expect((await backgrounds(page)).map((background) => background.type)).toEqual(['solid', 'gradient']);
});

test('takes hold of a stop anywhere on its 24 px, at the end of the bar and over a closer stop once it is chosen', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  const bar = panel(page).getByRole('group', { name: 'Colour stops' });
  await bar.scrollIntoViewIfNeeded();
  // The element a press at each edge of each handle lands on.
  const hits = await bar.evaluate((node) =>
    [...node.querySelectorAll('[role="slider"]')].map((handle) => {
      const box = handle.getBoundingClientRect();
      const y = box.top + box.height / 2;
      return [box.left + 0.5, box.right - 0.5].map((x) => document.elementFromPoint(x, y) === handle);
    }),
  );
  expect(hits).toEqual([
    [true, true],
    [true, true],
  ]);
  await panel(page).getByRole('slider', { name: 'Stop 1' }).focus();
  await page.keyboard.press('End');
  await panel(page).getByRole('slider', { name: 'Stop 2' }).focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  // Stop 1 sits at 100 % and Stop 2 at 98 %, a few px apart; Stop 1 chosen by keyboard is on top.
  await panel(page).getByRole('slider', { name: 'Stop 1' }).focus();
  const box = await stillBox(page, panel(page).getByRole('slider', { name: 'Stop 1' }));
  await page.mouse.move(box.x + 6, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 60, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  const fill = await fillOf(page);
  expect(fill?.type === 'gradient' && fill.stops[1]?.position).toBe(0.98);
  expect(fill?.type === 'gradient' && fill.stops[0]?.position).toBeLessThan(0.9);
});

test('speaks a glow moved by the arrow keys once per run of keys', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Mesh' }).check();
  await page.clock.runFor(1000);
  await expect(announcement(page)).toHaveText('Mesh background.');
  const said = await recordSpoken(page);
  await panel(page).getByRole('button', { name: /^Glow 1,/ }).focus();
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowDown']) await page.keyboard.press(key);
  await page.clock.runFor(2000);
  expect(await said()).toEqual(['Glow 1, X 27 %, Y 21 %']);
});

const pageTime = (page: Page) => page.evaluate(() => performance.now());

test('drops a waiting readout when anything else changes the background, the target, the slide or the section', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await addSlides(page, 1);
  await open(page);
  const writes = await recordWrites(page);
  const angle = panel(page).getByRole('spinbutton', { name: 'Angle' });
  const gradient = async (): Promise<void> => {
    await open(page);
    await page.getByTestId('slide-caption').nth(0).click();
    if (!(await panel(page).getByRole('radio', { name: 'This slide' }).isChecked())) await panel(page).getByRole('radio', { name: 'This slide' }).check();
    await panel(page).getByRole('radio', { name: 'Gradient' }).check();
    await expect(angle).toBeVisible();
  };
  const cases: [string, () => Promise<void>][] = [
    ['undo', () => undo(page).click()],
    [
      'redo after an undo',
      async () => {
        await undo(page).click();
        await page.getByRole('button', { name: /^Redo/ }).click();
      },
    ],
    ['a preset', () => panel(page).getByRole('group', { name: 'Presets' }).getByRole('button', { name: 'Tide' }).click()],
    ['a style switch', () => panel(page).getByRole('radio', { name: 'Mesh' }).check()],
    ['the all slides target', () => panel(page).getByRole('radio', { name: 'All slides' }).check()],
    ['another slide', () => page.getByTestId('slide-caption').nth(1).click()],
    ['closing the section', () => page.getByRole('tab', { name: 'Layers' }).click()],
  ];
  for (const [name, change] of cases) {
    await gradient();
    await page.clock.runFor(1000);
    const start = await pageTime(page);
    await angle.press('ArrowUp');
    await change();
    const changed = await pageTime(page);
    // The change came while the readout still waited.
    expect(changed - start, name).toBeLessThan(settleMs);
    await page.clock.runFor(3000);
    expect((await writes()).filter((written) => written.at > start && written.text.startsWith('Angle')), name).toEqual([]);
  }
  // Going back to one slide from All slides changes no fill, and still drops the readout.
  await gradient();
  await panel(page).getByRole('radio', { name: 'All slides' }).check();
  await page.clock.runFor(1000);
  const start = await pageTime(page);
  await angle.press('ArrowUp');
  await panel(page).getByRole('radio', { name: 'This slide' }).check();
  const changed = await pageTime(page);
  expect(changed - start).toBeLessThan(settleMs);
  await page.clock.runFor(3000);
  expect((await writes()).filter((written) => written.at > start && written.text.startsWith('Angle'))).toEqual([]);
});

test('builds a readout from the value its field has when spoken, and speaks a field that changes again while its readout waits once', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Mesh' }).check();
  await page.clock.runFor(1000);
  await expect(announcement(page)).toHaveText('Mesh background.');
  const said = await recordSpoken(page);
  const x = panel(page).getByRole('spinbutton', { name: 'Glow X' });
  const y = panel(page).getByRole('spinbutton', { name: 'Glow Y' });
  // Y is written at 600 ms and holds the region until 850 ms, so X, settled at 700 ms, waits in the queue behind it.
  await y.press('ArrowUp');
  await page.clock.runFor(100);
  await x.press('ArrowUp');
  await page.clock.runFor(650);
  // The glow keys move X while its readout waits; the readout says the value X has by then.
  await panel(page).getByRole('button', { name: /^Glow 1,/ }).press('ArrowRight');
  await page.clock.runFor(3000);
  expect(await said()).toEqual(['Glow Y 21 %', 'Glow X 27 %', 'Glow 1, X 27 %, Y 21 %']);
  // X changes again while its readout waits in the queue: only the newer readout is spoken.
  await y.press('ArrowUp');
  await page.clock.runFor(100);
  await x.press('ArrowUp');
  await page.clock.runFor(650);
  await x.press('ArrowUp');
  await page.clock.runFor(3000);
  expect((await said()).slice(3)).toEqual(['Glow Y 22 %', 'Glow X 29 %']);
});

test('speaks a field once with the value it has when spoken, and not at all when it is back where it started', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  await page.clock.runFor(1000);
  await expect(announcement(page)).toHaveText('Gradient background.');
  const said = await recordSpoken(page);
  const angle = panel(page).getByRole('spinbutton', { name: 'Angle' });
  for (let key = 0; key < 3; key += 1) {
    if (key > 0) await page.clock.runFor(400);
    await angle.press('ArrowUp');
  }
  // Nothing was spoken yet, so each key came before the one before it settled and the three are one run.
  expect(await said()).toEqual([]);
  await page.clock.runFor(2000);
  expect(await said()).toEqual(['Angle 183 °']);
  await angle.press('ArrowUp');
  await angle.press('ArrowDown');
  await page.clock.runFor(2000);
  expect(await said()).toEqual(['Angle 183 °']);
});

test('the live region shows announcements in order, the first two and the newest of one task, with no wait for a single one', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await open(page);
  const writes = await recordWrites(page);
  const presets = panel(page).getByRole('group', { name: 'Presets' });
  const pressInOneTask = (names: string[]) =>
    presets.evaluate((node, labels) => {
      const at = performance.now();
      for (const label of labels) [...node.querySelectorAll('button')].find((button) => button.textContent === label)?.click();
      return at;
    }, names);
  const spokenSince = async (at: number) => (await writes()).filter((written) => written.at >= at).map((written) => written.text);
  const applied = (...names: string[]) => names.map((name) => `${name} background applied.`);

  const single = await pressInOneTask(['Halo']);
  await page.clock.runFor(frameMs);
  // Shown in the first frame after the press: a text held back for any part of a gap is not there yet.
  expect(await spokenSince(single)).toEqual(applied('Halo'));

  await page.clock.runFor(2 * gapMs);
  const two = await pressInOneTask(['Tide', 'Ember']);
  await page.clock.runFor(frameMs);
  expect(await spokenSince(two)).toEqual(applied('Tide'));
  await page.clock.runFor(gapMs);
  expect(await spokenSince(two)).toEqual(applied('Tide', 'Ember'));

  await page.clock.runFor(2 * gapMs);
  // Past two, the texts between the first two and the newest of one task are dropped, so the newest waits two gaps at most.
  const five = await pressInOneTask(['Paper', 'Graphite', 'Frost', 'Meadow', 'Lagoon']);
  await page.clock.runFor(2 * gapMs + frameMs);
  expect(await spokenSince(five)).toEqual(applied('Paper', 'Graphite', 'Lagoon'));

  await page.clock.runFor(2 * gapMs);
  const names = ['Paper', 'Graphite', 'Tide', 'Ember', 'Frost', 'Meadow', 'Halo', 'Lagoon', 'Orchard', 'Awning'];
  const twenty = await pressInOneTask([...names, ...names]);
  await page.clock.runFor(2 * gapMs + frameMs);
  expect(await spokenSince(twenty)).toEqual(applied('Paper', 'Graphite', 'Awning'));
  await page.clock.runFor(4 * gapMs);
  expect(await spokenSince(twenty)).toEqual(applied('Paper', 'Graphite', 'Awning'));

  const twice = await pressInOneTask(['Halo', 'Halo']);
  await page.clock.runFor(gapMs + frameMs);
  expect(await spokenSince(twice)).toEqual(applied('Halo', 'Halo'));
});

test('empties the live region in the task of an announcement, so a text said again always changes the region', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  const halo = panel(page).getByRole('group', { name: 'Presets' }).getByRole('button', { name: 'Halo' });
  await halo.click();
  await expect(announcement(page)).toHaveText('Halo background applied.');
  // React may render an emptied state together with the next text, which leaves a repeated text unchanged and unread.
  // A press while the region still waits out its gap is queued, so the press is repeated until one finds it idle.
  const emptiedInTask = () =>
    halo.evaluate((button) => {
      (button as HTMLButtonElement).click();
      return document.querySelector('[data-testid="announcement"]')?.textContent;
    });
  await expect.poll(emptiedInTask, { timeout: 10_000 }).toBe('');
  await expect(announcement(page)).toHaveText('Halo background applied.');
});

test('speaks the last of nine quick slide moves soon after the last move, and no older position after it', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await addSlides(page, 9);
  const writes = await recordWrites(page);
  await page.getByRole('listbox', { name: 'Slides' }).getByRole('option').first().focus();
  await page.keyboard.press('Home');
  for (let move = 0; move < 9; move += 1) {
    if (move > 0) await page.clock.runFor(50);
    await page.keyboard.press('Alt+ArrowRight');
  }
  const last = await pageTime(page);
  // Old positions never hold the newest back by more than the one text being written.
  await page.clock.runFor(gapMs + frameMs);
  const newest = (await writes()).filter((written) => written.text === 'Slide moved to position 10 of 10');
  expect(newest.map((written) => written.at - last).every((after) => after <= gapMs + frameMs)).toBe(true);
  expect(newest).toHaveLength(1);
  await page.clock.runFor(2000);
  const moves = (await writes()).filter((written) => written.text.startsWith('Slide moved'));
  expect(moves.at(-1)?.text).toBe('Slide moved to position 10 of 10');
  expect(moves.filter((written) => written.text === 'Slide moved to position 10 of 10')).toHaveLength(1);
});

test('keeps the values of picked slides that share a style when that style is pressed, and sets one colour on all from the mixed control', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await addSlides(page, 2);
  await (await editorStore(page)).evaluate((store) => {
    const colours = ['#AA0000', '#00AA00', '#0000AA'];
    store.getState().project.slides.forEach((slide, index) => {
      store.dispatch({ type: 'setSlideBackground', slideId: slide.id, background: { type: 'solid', colour: colours[index] ?? '#000000' } });
    });
  });
  for (let step = 0; step < 6; step += 1) await page.getByRole('button', { name: 'Zoom out' }).click();
  await open(page);
  const captions = page.getByTestId('slide-caption');
  await captions.nth(0).click();
  await captions.nth(2).click({ modifiers: ['Shift'] });
  await expect(panel(page).getByText('The 3 picked slides have different backgrounds.', { exact: false })).toBeVisible();
  await page.clock.runFor(1000);
  const said = await recordSpoken(page);
  const before = await project(page);
  await expect(panel(page).getByRole('radio', { name: 'Solid' })).toBeChecked();
  await panel(page).getByRole('radio', { name: 'Solid' }).click();
  await page.clock.runFor(2000);
  expect(await project(page)).toEqual(before);
  expect(await said()).toEqual([]);
  await panel(page).getByRole('button', { name: 'Colour: Mixed' }).click();
  const hex = page.getByRole('textbox', { name: 'Hex' });
  await hex.fill('#123456');
  await hex.press('Enter');
  expect(await backgrounds(page)).toEqual(Array.from({ length: 3 }, () => ({ type: 'solid', colour: '#123456' })));
  await undo(page).click();
  expect(await project(page)).toEqual(before);
});

test('says once how many slides an edit made the same when picked slides share a style but differ, and not again after', async () => {
  launched = await launch();
  const { page } = launched;
  await addPictures(page, [{ width: 600, height: 1200, colour: '#2F6FED', detail: 0 }]);
  await pauseClock(page);
  await addSlides(page, 2);
  for (let step = 0; step < 6; step += 1) await page.getByRole('button', { name: 'Zoom out' }).click();
  await open(page);
  const captions = page.getByTestId('slide-caption');
  const said = await recordSpoken(page);
  const colours = ['#123456', '#654321'];
  const readouts: Partial<Record<string, string>> = { Gradient: 'Angle', Mesh: 'Glow 1', Pattern: 'Pattern scale', Image: 'Blur' };
  const edits: [string, () => Promise<void>][] = [
    [
      'Solid',
      async () => {
        await panel(page).getByRole('button', { name: /^Colour: / }).click();
        const hex = page.getByRole('textbox', { name: 'Hex' });
        colours.reverse();
        await hex.fill(colours[0] ?? '');
        await hex.press('Enter');
        await page.keyboard.press('Escape');
      },
    ],
    ['Gradient', () => panel(page).getByRole('spinbutton', { name: 'Angle' }).press('ArrowUp')],
    ['Mesh', () => panel(page).getByRole('button', { name: /^Glow 1,/ }).press('ArrowRight')],
    ['Pattern', () => panel(page).getByRole('spinbutton', { name: 'Pattern scale' }).press('ArrowUp')],
    ['Image', () => panel(page).getByRole('spinbutton', { name: 'Blur' }).press('ArrowUp')],
  ];
  for (const [style, edit] of edits) {
    await captions.nth(0).click();
    await panel(page).getByRole('radio', { name: style, exact: true }).check();
    if (style === 'Image') await panel(page).getByRole('group', { name: 'Library images' }).getByRole('button').first().click();
    await (await editorStore(page)).evaluate((store) => {
      const { slides } = store.getState().project;
      const first = slides[0]?.background;
      if (first?.type === 'panorama' || first === undefined) return;
      slides.slice(0, 3).forEach((slide, index) => {
        store.dispatch({ type: 'setSlideBackground', slideId: slide.id, background: { ...first, grain: index / 10 } });
      });
    });
    await captions.nth(2).click({ modifiers: ['Shift'] });
    await expect(panel(page).getByText('The 3 picked slides have different backgrounds.', { exact: false }), style).toBeVisible();
    await expect(panel(page).getByRole('radio', { name: style, exact: true }), style).toBeChecked();
    await page.clock.runFor(1000);
    const before = (await said()).length;
    await edit();
    await page.clock.runFor(2000);
    const spoken = (await said()).slice(before);
    expect(spoken.at(-1), style).toBe('Applied to 3 slides.');
    expect(spoken.filter((text) => text === 'Applied to 3 slides.'), style).toHaveLength(1);
    expect(new Set((await backgrounds(page)).slice(0, 3).map((background) => JSON.stringify(background))).size, style).toBe(1);
    // The slides are the same now, so a second edit says nothing about them.
    const after = (await said()).length;
    await edit();
    await page.clock.runFor(2500);
    // The field's own readout shows that the run settled; the colour control has none.
    const field = readouts[style];
    if (field) expect((await said()).slice(after).some((text) => text.startsWith(field)), style).toBe(true);
    expect((await said()).slice(after), style).not.toContain('Applied to 3 slides.');
  }
});

test('says how many slides an edit made the same after the field\'s own readout, however long the page takes between the two', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 2);
  for (let step = 0; step < 6; step += 1) await page.getByRole('button', { name: 'Zoom out' }).click();
  await open(page);
  const captions = page.getByTestId('slide-caption');
  await captions.nth(0).click();
  await panel(page).getByRole('radio', { name: 'Gradient', exact: true }).check();
  await expect(announcement(page)).toHaveText('Gradient background.');
  await (await editorStore(page)).evaluate((store) => {
    const { slides } = store.getState().project;
    const first = slides[0]?.background;
    if (first?.type === 'panorama' || first === undefined) return;
    slides.slice(0, 3).forEach((slide, index) => {
      store.dispatch({ type: 'setSlideBackground', slideId: slide.id, background: { ...first, grain: index / 10 } });
    });
  });
  await captions.nth(2).click({ modifiers: ['Shift'] });
  await expect(panel(page).getByText('The 3 picked slides have different backgrounds.', { exact: false })).toBeVisible();
  // Each timer of half a second or more is followed by 5 ms of work, as a slow machine would spend between two calls.
  await page.evaluate(() => {
    const plain = window.setTimeout.bind(window);
    window.setTimeout = ((handler: TimerHandler, timeout?: number, ...rest: unknown[]) => {
      const id = plain(handler, timeout, ...rest);
      if ((timeout ?? 0) >= 500) for (const end = performance.now() + 5; performance.now() < end; );
      return id;
    }) as typeof window.setTimeout;
  });
  const said = await recordSpoken(page);
  await panel(page).getByRole('spinbutton', { name: 'Angle' }).press('ArrowUp');
  await expect.poll(said).toHaveLength(2);
  expect(await said()).toEqual(['Angle 181 °', 'Applied to 3 slides.']);
});

const appliedCases: [string, ((page: Page) => Promise<void>) | undefined][] = [
  ['with no other change says it once after the readout', undefined],
  ['drops it when the edit is undone', (page) => undo(page).click()],
  ['drops it when another slide is chosen', (page) => page.getByTestId('slide-caption').nth(1).click()],
];
for (const [name, change] of appliedCases) {
  test(`how many slides an edit made the same, in the gap after the field's readout: ${name}`, async () => {
    launched = await launch();
    const { page } = launched;
    await pauseClock(page);
    await addSlides(page, 2);
    for (let step = 0; step < 6; step += 1) await page.getByRole('button', { name: 'Zoom out' }).click();
    await open(page);
    const captions = page.getByTestId('slide-caption');
    await captions.nth(0).click();
    await panel(page).getByRole('radio', { name: 'Gradient', exact: true }).check();
    await (await editorStore(page)).evaluate((store) => {
      const { slides } = store.getState().project;
      const first = slides[0]?.background;
      if (first?.type === 'panorama' || first === undefined) return;
      slides.slice(0, 3).forEach((slide, index) => {
        store.dispatch({ type: 'setSlideBackground', slideId: slide.id, background: { ...first, grain: index / 10 } });
      });
    });
    await captions.nth(2).click({ modifiers: ['Shift'] });
    await expect(panel(page).getByText('The 3 picked slides have different backgrounds.', { exact: false })).toBeVisible();
    await page.clock.runFor(1000);
    const said = await recordSpoken(page);
    await panel(page).getByRole('spinbutton', { name: 'Angle' }).press('ArrowUp');
    // The readout is written; the slide count still waits one gap behind it.
    await page.clock.runFor(settleMs + frameMs);
    expect(await said()).toEqual(['Angle 181 °']);
    await change?.(page);
    await page.clock.runFor(3000);
    expect(await said()).toEqual(change ? ['Angle 181 °'] : ['Angle 181 °', 'Applied to 3 slides.']);
  });
}

test('shows the note for a mixed pick in the same view as the first control of the style at 1100 by 700', async () => {
  launched = await launch();
  const { app, page } = launched;
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1100, 700);
  });
  await addSlides(page, 1);
  await open(page);
  await panel(page).getByRole('radio', { name: 'Gradient' }).check();
  await (await editorStore(page)).evaluate((store) => {
    const { slides } = store.getState().project;
    const first = slides[0]?.background;
    if (first?.type !== 'gradient' || first.kind !== 'linear') return;
    const second = slides[1];
    if (second) store.dispatch({ type: 'setSlideBackground', slideId: second.id, background: { ...first, angle: 45 } });
  });
  const captions = page.getByTestId('slide-caption');
  await captions.nth(0).click();
  await captions.nth(1).click({ modifiers: ['Shift'] });
  const note = panel(page).getByText('The 2 picked slides have different backgrounds.', { exact: false });
  const control = note.locator('xpath=following-sibling::*[1]').locator('input, button').first();
  await control.scrollIntoViewIfNeeded();
  await settle(page);
  const view = await page.locator('.section-body').boundingBox();
  const noteBox = await note.boundingBox();
  const controlBox = await control.boundingBox();
  for (const box of [noteBox, controlBox]) {
    expect(box && view && box.y >= view.y && box.y + box.height <= view.y + view.height).toBe(true);
  }
});

test('applies a style to a pick holding part of a panorama, and to a pick across two panoramas, in one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 4);
  await (await editorStore(page)).evaluate((store) => {
    const ids = store.getState().project.slides.map((slide) => slide.id);
    store.dispatch({ type: 'createPanorama', slideIds: ids.slice(0, 2), background: { type: 'solid', colour: '#336699' } });
    store.dispatch({ type: 'createPanorama', slideIds: ids.slice(3, 5), background: { type: 'solid', colour: '#993366' } });
  });
  for (let step = 0; step < 6; step += 1) await page.getByRole('button', { name: 'Zoom out' }).click();
  await open(page);
  const captions = page.getByTestId('slide-caption');
  const add = process.platform === 'darwin' ? 'Meta' : 'Control';
  const picks: [string, number[]][] = [
    ['part of a panorama', [1, 2]],
    ['across two panoramas', [1, 3]],
  ];
  for (const [name, indexes] of picks) {
    await captions.nth(indexes[0] ?? 0).click();
    for (const index of indexes.slice(1)) await captions.nth(index).click({ modifiers: [add] });
    await expect(page.locator('[role="option"][aria-selected="true"]'), name).toHaveCount(indexes.length);
    const before = await project(page);
    await panel(page).getByRole('radio', { name: 'Gradient', exact: true }).check();
    const all = await backgrounds(page);
    const picked = indexes.map((index) => all[index]);
    expect(picked.every((background) => background?.type === 'gradient'), name).toBe(true);
    expect(new Set(picked.map((background) => JSON.stringify(background))).size, name).toBe(1);
    await undo(page).click();
    expect(await project(page), name).toEqual(before);
  }
});
