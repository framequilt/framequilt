import { rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { bundledFonts } from '../../src/renderer/assets/fonts/fonts';
import { recordRedraws, settle, zoomSettled } from './settle';
import { editorStore, launch, type Launched } from './launch';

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
const options = (page: Page) => popover(page, 'Font').getByRole('option');
const fontIds = async (page: Page) => (await editorStore(page)).evaluate((store) => (store.getState().project.slides[0]?.layers ?? []).map((layer) => (layer.type === 'text' ? layer.fontId : null)));
const undo = (page: Page) => page.getByRole('button', { name: /^Undo/ });
const renders = async (page: Page) => Number(await page.locator('[role="option"][aria-current="true"] canvas').getAttribute('data-renders'));
/** Whether the current slide's drawn picture shows anything on its white background. */
const hasInk = (page: Page) =>
  page.locator('[role="option"][aria-current="true"] canvas[data-renders]').evaluate((node) => {
    const canvas = node as HTMLCanvasElement;
    return canvas.getContext('2d', { willReadFrequently: true })?.getImageData(0, 0, canvas.width, canvas.height).data.some((value) => value !== 255);
  });
const hasFace = (page: Page, family: string) => page.evaluate((name) => [...document.fonts].some((face) => face.family.replaceAll('"', '') === name), family);

const addText = async (page: Page) => {
  await page.getByRole('tab', { name: 'Text' }).click();
  await page.getByRole('button', { name: 'Add text' }).click();
};

const openPicker = async (page: Page) => {
  await trigger(page, 'Font').focus();
  await page.keyboard.press('Enter');
  await expect(search(page)).toBeFocused();
};

test('searches, picks with Enter as one undo step, and redraws the slide once, in the new face', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await expect.poll(() => hasInk(page)).toBe(true);
  await zoomSettled(page);
  const redraws = await recordRedraws(page);
  await openPicker(page);
  await page.keyboard.type('FRAUN');
  await expect(options(page)).toHaveText(['Fraunces']);
  const before = await renders(page);
  await page.keyboard.press('Enter');
  await expect(popover(page, 'Font')).toBeHidden();
  await expect(trigger(page, 'Font')).toBeFocused();
  await expect(trigger(page, 'Font')).toHaveAccessibleName('Font: Fraunces');
  expect(await fontIds(page)).toEqual(['fraunces']);
  await expect(undo(page)).toHaveAccessibleName('Undo Font');
  // The draw waits for the face, so the pick gives exactly one new picture and no second one after a fallback.
  await expect.poll(() => renders(page)).toBeGreaterThan(before);
  expect(await page.evaluate(() => document.fonts.check('700 40px "fraunces"'))).toBe(true);
  await zoomSettled(page);
  // That one draw keeps the picture size, unless it also serves a new window size.
  expect(await redraws()).toBeLessThanOrEqual(1);
  await undo(page).click();
  expect(await fontIds(page)).toEqual(['inter']);
});

test('moves the active row with the arrow keys and closes on Escape without a change', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await openPicker(page);
  const active = () => search(page).getAttribute('aria-activedescendant');
  const first = await active();
  await expect(popover(page, 'Font').getByRole('option', { name: 'Inter' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  expect(await active()).not.toBe(first);
  await expect(page.locator(`[id="${(await active()) ?? ''}"]`)).toHaveAttribute('data-active', 'true');
  await page.keyboard.press('Escape');
  await expect(popover(page, 'Font')).toBeHidden();
  await expect(trigger(page, 'Font')).toBeFocused();
  expect(await fontIds(page)).toEqual(['inter']);
  await expect(undo(page)).toHaveAccessibleName('Undo Add layer');
});

test('says when no font matches and clears the search on request', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await openPicker(page);
  await page.keyboard.type('zzz');
  await expect(popover(page, 'Font').getByText('No fonts match “zzz”.')).toBeVisible();
  await expect(options(page)).toHaveCount(0);
  await popover(page, 'Font').getByRole('button', { name: 'Clear search' }).focus();
  await page.keyboard.press('Enter');
  await expect(search(page)).toBeFocused();
  await expect(search(page)).toHaveValue('');
  expect(await options(page).count()).toBeGreaterThanOrEqual(24);
});

test('narrows the list to one category', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await openPicker(page);
  const mono = popover(page, 'Font').getByRole('button', { name: 'Mono', exact: true });
  await mono.focus();
  await page.keyboard.press('Enter');
  await expect(mono).toHaveAttribute('aria-pressed', 'true');
  await expect(options(page)).toHaveText(['JetBrains Mono', 'Space Mono']);
});

test('puts the fonts picked this session first, newest first', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  for (const name of ['caveat', 'syne']) {
    await openPicker(page);
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
  }
  await openPicker(page);
  const recent = popover(page, 'Font').getByRole('group', { name: 'Recent' }).getByRole('option');
  await expect(recent).toHaveText(['Syne', 'Caveat']);
});

test('loads each face only when its row comes into view', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await openPicker(page);
  await expect.poll(() => hasFace(page, 'caveat')).toBe(true);
  expect(await hasFace(page, 'work-sans')).toBe(false);
  await popover(page, 'Font').getByRole('listbox').evaluate((list) => {
    list.scrollTop = list.scrollHeight;
  });
  await expect.poll(() => hasFace(page, 'work-sans')).toBe(true);
});

for (const [width, height] of [
  [1100, 700],
  [1024, 768],
] as const) {
  test(`keeps both popovers inside the window with no sideways scroll at ${String(width)} by ${String(height)}`, async () => {
    launched = await launch();
    const { app, page } = launched;
    // The window keeps its minimum width, so a 1024 wide work area gives a window as wide as that minimum.
    await app.evaluate(({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0]?.setSize(...size);
    }, [width, height] as const);
    await expect.poll(() => page.evaluate(() => window.innerHeight)).toBeLessThanOrEqual(height);
    await addText(page);
    for (const name of ['Font', 'Text colour']) {
      await trigger(page, name).focus();
      await page.keyboard.press('Enter');
      const dialog = popover(page, name);
      await expect(dialog).toBeVisible();
      await settle(page);
      const fit = await dialog.evaluate((node) => {
        const box = node.getBoundingClientRect();
        return {
          inside: box.left >= 0 && box.top >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight,
          sideways: node.scrollWidth > node.clientWidth || document.documentElement.scrollWidth > window.innerWidth,
        };
      });
      expect(fit, name).toEqual({ inside: true, sideways: false });
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
  });
}

const weights = async (page: Page) => (await editorStore(page)).evaluate((store) => (store.getState().project.slides[0]?.layers ?? []).map((layer) => (layer.type === 'text' ? layer.weight : null)));
const pickByName = async (page: Page, query: string) => {
  await openPicker(page);
  await page.keyboard.type(query);
  await page.keyboard.press('Enter');
  await expect(popover(page, 'Font')).toBeHidden();
};

test('sets the weight to the only one a single-weight family has, in the same undo step as the font', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  expect(await weights(page)).toEqual([700]);
  await pickByName(page, 'bebas');
  expect(await fontIds(page)).toEqual(['bebas-neue']);
  expect(await weights(page)).toEqual([400]);
  await expect(undo(page)).toHaveAccessibleName('Undo Font');
  await undo(page).click();
  expect(await fontIds(page)).toEqual(['inter']);
  expect(await weights(page)).toEqual([700]);
});

test('brings the weight into the range of a variable family on a pick', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await (await editorStore(page)).evaluate((store) => {
    const ids = (store.getState().project.slides[0]?.layers ?? []).map((layer) => layer.id);
    store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { type: 'text', weight: 900 } });
  });
  await pickByName(page, 'syne');
  expect(await fontIds(page)).toEqual(['syne']);
  expect(await weights(page)).toEqual([800]);
  await undo(page).click();
  expect(await weights(page)).toEqual([900]);
});

test('shows an Arabic sample in its own face beside the name of the Arabic family in the list, and the whole name on the button', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await openPicker(page);
  await page.keyboard.type('arabic');
  const row = popover(page, 'Font').getByRole('option', { name: 'Noto Sans Arabic' });
  const sample = row.locator('[lang="ar"]');
  await expect(sample).toHaveText(/[\u0600-\u06FF]/);
  expect(await sample.evaluate((node) => getComputedStyle(node).fontFamily)).toMatch(/^"?noto-sans-arabic/);
  await page.keyboard.press('Enter');
  await expect(trigger(page, 'Font')).toHaveAccessibleName('Font: Noto Sans Arabic');
  await expect(trigger(page, 'Font').locator('[lang="ar"]')).toHaveCount(0);
  await expect(trigger(page, 'Font').locator('.font-trigger-name')).toHaveText('Noto Sans Arabic');
});

test('shows the whole name of every family on the font button, at the default window and at the smallest one', async () => {
  launched = await launch();
  const { app, page } = launched;
  await addText(page);
  const store = await editorStore(page);
  const cut = async (): Promise<string[]> => {
    const names: string[] = [];
    for (const font of bundledFonts) {
      await store.evaluate((editor, fontId) => {
        const ids = (editor.getState().project.slides[0]?.layers ?? []).map((layer) => layer.id);
        editor.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { type: 'text', fontId } });
      }, font.id);
      const name = trigger(page, 'Font').locator('.font-trigger-name');
      await expect(name).toHaveText(font.name);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      if (await name.evaluate((node) => node.scrollWidth > node.clientWidth)) names.push(font.name);
    }
    return names;
  };
  expect(await cut()).toEqual([]);
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1100, 700);
  });
  // The outer size is compared: a Windows window frame takes part of the width.
  await expect.poll(() => page.evaluate(() => [window.outerWidth, window.outerHeight])).toEqual([1100, 700]);
  expect(await cut()).toEqual([]);
});

test('closes and returns focus to the button when Tab leaves the font popover, in both directions', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  for (const key of ['Tab', 'Shift+Tab']) {
    await openPicker(page);
    for (let press = 0; press < 20 && (await popover(page, 'Font').isVisible()); press += 1) await page.keyboard.press(key);
    await expect(popover(page, 'Font')).toBeHidden();
    await expect(trigger(page, 'Font')).toBeFocused();
  }
});
