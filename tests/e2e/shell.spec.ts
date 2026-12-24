import { rm } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { launch, type Launched } from './launch';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
});

test('switches section tabs by click', async () => {
  launched = await launch();
  const { page } = launched;
  await expect(page.getByRole('tab', { name: 'Themes' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Device' }).click();
  await expect(page.getByRole('tab', { name: 'Device' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Themes' })).toHaveAttribute('aria-selected', 'false');
  await expect(page.getByRole('tabpanel', { name: 'Device' })).toBeVisible();
});

test('moves between section tabs with the arrow keys and keeps one tab stop', async () => {
  launched = await launch();
  const { page } = launched;
  const tablist = page.getByRole('tablist', { name: 'Sections' });
  await page.getByRole('tab', { name: 'Themes' }).focus();

  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Text' })).toBeFocused();
  await expect(page.getByRole('tabpanel', { name: 'Text' })).toBeVisible();

  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('tab', { name: 'Project' })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Project' })).toHaveAttribute('aria-selected', 'true');

  await expect(tablist.locator('[tabindex="0"]')).toHaveCount(1);
  await expect(tablist.locator('[tabindex="0"]')).toHaveAccessibleName('Project');
});

test('has no horizontal scroll at the minimum window size', async () => {
  launched = await launch();
  const { app, page } = launched;
  await expect(page.getByRole('tablist')).toBeVisible();
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1100, 700);
  });
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getSize())).toEqual([1100, 700]);
  await expect.poll(() => page.evaluate(() => window.outerWidth)).toBe(1100);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('sets lang and dir on the root element from the language setting', async () => {
  launched = await launch();
  const { page } = launched;
  await expect(page.getByRole('tablist')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
});

test('points every aria-controls at an element on the page', async () => {
  launched = await launch();
  const { page } = launched;
  await expect(page.getByRole('tablist')).toBeVisible();
  const missing = await page.evaluate(() =>
    [...document.querySelectorAll('[aria-controls]')]
      .flatMap((element) => (element.getAttribute('aria-controls') ?? '').split(/\s+/))
      .filter((id) => !document.getElementById(id)),
  );
  expect(missing).toEqual([]);
});
