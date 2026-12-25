import { rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { holdClose, sendHeldClose } from './dialog';
import { launch, type Bridge, type Launched } from './launch';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
});

const bodyBackground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const settingsDialog = (page: Page) => page.getByRole('dialog', { name: 'Settings' });
// Playwright's Electron launcher emulates a light colour scheme unless told not to.
const followNativeTheme = (page: Page) => page.emulateMedia({ colorScheme: null });

test('opens Settings from the top bar button', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(settingsDialog(page)).toBeVisible();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(settingsDialog(page)).toBeHidden();
});

test('opens Settings from the native menu item', async () => {
  launched = await launch();
  const { app, page } = launched;
  await expect
    .poll(() => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('settings.open')?.enabled))
    .toBe(true);
  await app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()?.getMenuItemById('settings.open')?.click();
  });
  await expect(settingsDialog(page)).toBeVisible();
});

for (const [way, close] of [
  ['Escape', (page: Page) => page.keyboard.press('Escape')],
  ['its close button', (page: Page) => page.getByRole('button', { name: 'Close settings' }).click()],
] as const) {
  const openThenClose = async (page: Page) => {
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(settingsDialog(page)).toBeVisible();
    await holdClose(page);
    await close(page);
    await expect(settingsDialog(page)).toBeHidden();
  };

  test(`stays open when the menu reopens Settings before the close event of its closing by ${way} arrives`, async () => {
    launched = await launch();
    const { app, page } = launched;
    await openThenClose(page);
    await app.evaluate(({ Menu }) => {
      Menu.getApplicationMenu()?.getMenuItemById('settings.open')?.click();
    });
    await expect(settingsDialog(page)).toBeVisible();
    await sendHeldClose(page);
    await expect(settingsDialog(page)).toBeVisible();
  });

  test(`stays open when the close event of a closing by ${way} arrives between a reopen of Settings and its render`, async () => {
    launched = await launch();
    const { page } = launched;
    await openThenClose(page);
    await sendHeldClose(page, 'Settings');
    await expect(settingsDialog(page)).toBeVisible();
  });
}

test('enables only the menu actions whose feature exists', async () => {
  launched = await launch();
  const { app } = launched;
  await expect
    .poll(() => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('settings.open')?.enabled))
    .toBe(true);
  const enabled = await app.evaluate(({ Menu }) =>
    ['project.new', 'project.save', 'export', 'edit.delete', 'edit.undo', 'edit.redo', 'help.shortcuts', 'view.zoomIn', 'view.zoomFit', 'view.toggleGuides'].map(
      (id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled,
    ),
  );
  expect(enabled).toEqual([false, false, false, false, false, false, true, true, true, true]);
});

test('switches to the light colours at once and keeps them after a relaunch', async () => {
  const first = await launch();
  const { page } = first;
  await followNativeTheme(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('radio', { name: 'Dark' }).check();
  await expect.poll(() => bodyBackground(page)).toBe('rgb(21, 24, 30)');
  await page.getByRole('radio', { name: 'Light' }).check();
  await expect.poll(() => bodyBackground(page)).toBe('rgb(238, 240, 244)');
  await first.app.close();

  launched = await launch([], first.userData);
  const again = launched.page;
  await followNativeTheme(again);
  await expect(again.getByRole('tablist')).toBeVisible();
  await expect.poll(() => bodyBackground(again)).toBe('rgb(238, 240, 244)');
  await again.getByRole('button', { name: 'Settings' }).click();
  await expect(again.getByRole('radio', { name: 'Light' })).toBeChecked();
});

test('opens Settings, changes appearance and closes with Escape using only the keyboard', async () => {
  launched = await launch();
  const { page } = launched;
  await followNativeTheme(page);
  await expect(page.getByRole('tablist')).toBeVisible();
  const focusedName = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent);

  for (let presses = 0; presses < 20 && (await focusedName()) !== 'Settings'; presses += 1) {
    await page.keyboard.press('Tab');
  }
  await expect(page.getByRole('button', { name: 'Settings' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(settingsDialog(page)).toBeVisible();

  await page.keyboard.press('Tab');
  await expect(page.getByRole('radio', { name: 'System' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
  await expect.poll(() => bodyBackground(page)).toBe('rgb(21, 24, 30)');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Light' })).toBeChecked();
  await expect.poll(() => bodyBackground(page)).toBe('rgb(238, 240, 244)');

  await page.keyboard.press('Escape');
  await expect(settingsDialog(page)).toBeHidden();
});

test('ignores the editor shortcuts while Settings is open', async () => {
  launched = await launch();
  const { app, page } = launched;
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await expect(page.getByRole('button', { name: 'Undo Add layer' })).toBeEnabled();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(settingsDialog(page)).toBeVisible();
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press('Delete');
  await page.keyboard.press(`${mod}+a`);
  // The reply to an invoke can overtake a message main sent earlier, so the page itself reports the menu message. Its listeners
  // run in the order they were added, so once this one has run, the editor's own listener has handled the message.
  // Wrapped in an object because evaluateHandle would wait for a promise it is given.
  const delivered = await page.evaluateHandle(() => ({
    done: new Promise<void>((resolve) => {
      const stop = (window as unknown as Bridge).framequilt.onMenuAction(() => {
        stop();
        resolve();
      });
    }),
  }));
  await app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()?.getMenuItemById('edit.undo')?.click();
  });
  await delivered.evaluate((handle) => handle.done);
  await page.keyboard.press('Escape');
  await expect(settingsDialog(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Undo Add layer' })).toBeEnabled();
  await expect(page.getByRole('button', { name: /^Redo/ })).toBeDisabled();
});
