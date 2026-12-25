import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { menuActions } from '../../src/shared/menu';
import { holdClose, sendHeldClose } from './dialog';
import { editorStore, launch, root, type Launched } from './launch';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
});

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const status = (page: Page) => page.getByTestId('selection-status');
const currentSlide = (page: Page) => page.locator('[role="option"][aria-current="true"]');
const layerCount = async (page: Page) => (await editorStore(page)).evaluate((store) => store.getState().project.slides.map((slide) => slide.layers.length));

const addShape = async (page: Page, name: 'Rectangle' | 'Ellipse') => {
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name }).click();
};

// Screenshots wait for the open animations and colour transitions to end.
const settled = (page: Page) => page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));

const clickMenu = (launchedApp: Launched, id: string) =>
  launchedApp.app.evaluate(({ Menu }, itemId) => {
    Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click();
  }, id);

test('copies a layer on one slide and pastes it on another, then pastes again offset on the same slide', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Rectangle');
  await currentSlide(page).focus();
  await page.keyboard.press(`${mod}+c`);
  await page.getByRole('button', { name: 'Add slide', exact: true }).click();
  await currentSlide(page).focus();
  await page.keyboard.press(`${mod}+v`);
  await expect(status(page)).toHaveText('Rectangle, shape, selected');
  await expect(page.getByRole('button', { name: 'Undo Paste' })).toBeEnabled();
  expect(await layerCount(page)).toEqual([1, 1]);
  const store = await editorStore(page);
  const [source, pasted] = await store.evaluate((editor) => editor.getState().project.slides.map((slide) => slide.layers[0]));
  expect(pasted).toMatchObject({ x: source?.x, y: source?.y, w: source?.w });
  await page.keyboard.press(`${mod}+v`);
  const again = await store.evaluate((editor) => editor.getState().project.slides[1]?.layers[1]);
  expect(again).toMatchObject({ x: (source?.x ?? 0) + 20, y: (source?.y ?? 0) + 20 });
  await page.getByRole('button', { name: 'Undo Paste' }).click();
  expect(await layerCount(page)).toEqual([1, 1]);
});

test('pastes a copied layer with the paste key through the system clipboard', async () => {
  test.skip(!process.env['CI'], 'reads the system clipboard, so it runs only on CI');
  launched = await launch([], undefined, { systemClipboard: true });
  const { page } = launched;
  await addShape(page, 'Rectangle');
  await currentSlide(page).focus();
  await page.keyboard.press(`${mod}+c`);
  await page.keyboard.press(`${mod}+v`);
  await expect.poll(() => layerCount(page)).toEqual([2]);
  await expect(page.getByRole('button', { name: 'Undo Paste' })).toBeEnabled();
});

test('cuts and duplicates with the keys, and copies and pastes from the Edit menu', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Rectangle');
  await currentSlide(page).focus();
  await page.keyboard.press(`${mod}+d`);
  await expect(page.getByRole('button', { name: 'Undo Duplicate' })).toBeEnabled();
  expect(await layerCount(page)).toEqual([2]);
  await page.keyboard.press(`${mod}+x`);
  await expect(page.getByRole('button', { name: 'Undo Cut' })).toBeEnabled();
  expect(await layerCount(page)).toEqual([1]);
  await page.keyboard.press(`${mod}+a`);
  await clickMenu(launched, 'edit.copy');
  await expect.poll(() => launched?.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('edit.paste')?.enabled)).toBe(true);
  await clickMenu(launched, 'edit.paste');
  await expect.poll(() => layerCount(page)).toEqual([2]);
});

test("sends Paste from the Edit menu through the page's native paste, with and without a text field focused", async () => {
  launched = await launch();
  const { app, page } = launched;
  // A recorder stands in for the native paste, so the test never reads the system clipboard.
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]?.webContents;
    if (!contents) throw new Error('no window');
    const calls: string[] = [];
    Object.assign(globalThis, { pasteCalls: calls });
    contents.paste = () => {
      calls.push('paste');
    };
  });
  const calls = () => app.evaluate(() => (globalThis as unknown as { pasteCalls: string[] }).pasteCalls.length);
  // Enabled with nothing copied: only the paste event can tell whether the clipboard holds a picture.
  await expect.poll(() => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('edit.paste')?.enabled)).toBe(true);
  await currentSlide(page).focus();
  await clickMenu(launched, 'edit.paste');
  await expect.poll(calls).toBe(1);
  await addShape(page, 'Rectangle');
  await page.getByRole('textbox', { name: 'Name', exact: true }).focus();
  await clickMenu(launched, 'edit.paste');
  await expect.poll(calls).toBe(2);
  expect(await layerCount(page)).toEqual([1]);
});

test('enables Paste in the slide menu once something is copied', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Ellipse');
  await currentSlide(page).focus();
  await page.keyboard.press(`${mod}+c`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'Slide actions' });
  await expect(menu.getByRole('menuitem', { name: 'Paste' })).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await layerCount(page)).toEqual([2]);
});

test('leaves the clipboard and bare keys to a text field', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Rectangle');
  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  // Copying the field's own text first keeps the paste independent of what the clipboard held before.
  await name.selectText();
  await page.keyboard.press(`${mod}+c`);
  // ArrowRight collapses the selection to its end on every platform; End on macOS scrolls a scrollable panel instead.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press(`${mod}+v`);
  await page.keyboard.press(`${mod}+d`);
  for (const key of ['[', ']', '?', 'ArrowLeft', 'Delete', 'Backspace']) await page.keyboard.press(key);
  await expect(name).toHaveValue('RectangleRectangle[');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeHidden();
  expect(await layerCount(page)).toEqual([1]);
  await expect(page.getByRole('button', { name: 'Undo Add layer' })).toBeEnabled();
});

test('opens the shortcuts dialog with ?, listing every shortcut of the shared table', async () => {
  launched = await launch();
  const { page } = launched;
  await currentSlide(page).focus();
  await page.keyboard.press('?');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.shortcut-row')).toHaveCount(menuActions.length);
  const undo = dialog.locator('[data-action="edit.undo"] kbd');
  await expect(undo).toHaveText(process.platform === 'darwin' ? '⌘Z' : 'Ctrl+Z');
  await expect(dialog.locator('[data-action="edit.delete"] kbd')).toHaveCount(2);
  // Editor keys do nothing behind the dialog.
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(currentSlide(page)).toBeFocused();
  await clickMenu(launched, 'help.shortcuts');
  await expect(dialog).toBeVisible();
});

for (const [way, close] of [
  ['Escape', (page: Page) => page.keyboard.press('Escape')],
  ['its close button', (page: Page) => page.getByRole('button', { name: 'Close keyboard shortcuts' }).click()],
] as const) {
  const openThenClose = async (app: Launched) => {
    const { page } = app;
    await currentSlide(page).focus();
    await page.keyboard.press('?');
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(dialog).toBeVisible();
    await holdClose(page);
    await close(page);
    await expect(dialog).toBeHidden();
    return dialog;
  };

  test(`stays open when the menu reopens the shortcuts dialog before the close event of its closing by ${way} arrives`, async () => {
    launched = await launch();
    const dialog = await openThenClose(launched);
    await clickMenu(launched, 'help.shortcuts');
    await expect(dialog).toBeVisible();
    await sendHeldClose(launched.page);
    await expect(dialog).toBeVisible();
  });

  test(`stays open when the close event of a closing by ${way} arrives between a reopen of the shortcuts dialog and its render`, async () => {
    launched = await launch();
    const dialog = await openThenClose(launched);
    await sendHeldClose(launched.page, 'Keyboard shortcuts');
    await expect(dialog).toBeVisible();
  });
}

test('marks the shortcuts whose feature is missing, and every menu item that is enabled is not marked', async () => {
  launched = await launch();
  const { app, page } = launched;
  await addShape(page, 'Rectangle');
  await currentSlide(page).focus();
  await page.keyboard.press(`${mod}+c`);
  await page.keyboard.press('?');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  for (const id of ['project.new', 'project.open', 'project.save', 'project.saveAs', 'export']) {
    await expect(dialog.locator(`[data-action="${id}"]`)).toContainText('Not available yet');
  }
  await expect(dialog.locator('[data-action="edit.undo"]')).not.toContainText('Not available yet');
  const enabled = await app.evaluate(({ Menu }, ids) => ids.filter((id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled === true), menuActions.map((action) => action.id));
  expect(enabled.length).toBeGreaterThan(10);
  for (const id of enabled) await expect(dialog.locator(`[data-action="${id}"]`)).toHaveAttribute('data-available', 'true');
  await expect(dialog.locator('[data-available="false"]')).toHaveCount(5);
});

test('fits every shortcut in the dialog at the default and at a large window', async () => {
  launched = await launch();
  const { app, page } = launched;
  await currentSlide(page).focus();
  await page.keyboard.press('?');
  const rows = page.getByRole('dialog', { name: 'Keyboard shortcuts' }).locator('.shortcut-row');
  await expect(rows).toHaveCount(menuActions.length);
  for (const row of await rows.all()) await expect(row).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  // A zoomed-out page gives a 1150 px tall viewport on displays too small for such a window.
  const height = await page.evaluate(() => window.innerHeight);
  await app.evaluate(({ BrowserWindow }, factor) => {
    BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(factor);
  }, height / 1150);
  await expect.poll(() => page.evaluate(() => window.innerHeight)).toBeGreaterThanOrEqual(1140);
  await currentSlide(page).focus();
  await page.keyboard.press('?');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  // A fractional zoom factor can leave a rounding gap of a ten-thousandth of a row, so whole means 99 percent here.
  await expect(dialog.locator('[data-action="help.shortcuts"]')).toBeInViewport({ ratio: 0.99 });
  await expect(dialog.locator('[data-action="settings.open"]')).toBeInViewport({ ratio: 0.99 });
});

for (const theme of ['light', 'dark'] as const) {
  test(`draws the layers panel, inspector, slide menu and shortcuts dialog in ${theme}`, async () => {
    launched = await launch();
    const { app, page } = launched;
    await app.evaluate(({ nativeTheme }, source) => {
      nativeTheme.themeSource = source;
    }, theme);
    await page.emulateMedia({ colorScheme: theme });
    const shots = join(root, 'test-results/panel-shots');
    await mkdir(shots, { recursive: true });
    await addShape(page, 'Rectangle');
    await addShape(page, 'Ellipse');
    await page.getByRole('tab', { name: 'Text' }).click();
    await page.getByRole('button', { name: 'Add text' }).click();
    await page.getByRole('tab', { name: 'Layers' }).click();
    const tree = page.getByRole('tree');
    await tree.getByRole('treeitem', { name: /^Ellipse/ }).click();
    await tree.getByRole('treeitem', { name: /^Rectangle/ }).click({ modifiers: ['Shift'] });
    await page.keyboard.press(`${mod}+g`);
    await tree.getByRole('treeitem', { name: /^Text/ }).click();
    await page.keyboard.press(`${mod}+Shift+l`);
    await settled(page);
    await page.screenshot({ path: join(shots, `layers-inspector-one-${theme}.png`) });
    await tree.getByRole('treeitem', { name: /^Group/ }).click({ modifiers: ['Shift'] });
    await settled(page);
    await page.screenshot({ path: join(shots, `inspector-several-${theme}.png`) });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Add slide', exact: true }).click();
    await page.getByTestId('slide-caption').first().click({ button: 'right' });
    await expect(page.getByRole('menu', { name: 'Slide actions' })).toBeVisible();
    await settled(page);
    await page.screenshot({ path: join(shots, `slide-menu-${theme}.png`) });
    await page.keyboard.press('Escape');
    await currentSlide(page).focus();
    await page.keyboard.press('?');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await settled(page);
    await page.screenshot({ path: join(shots, `shortcuts-${theme}.png`) });
  });
}
