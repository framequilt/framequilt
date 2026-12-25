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

test('reports a failed draw as a warning and draws the slide again on the next change', async () => {
  launched = await launch();
  const { page } = launched;
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const canvas = page.locator('canvas.slide-canvas').first();
  const width = page.getByRole('complementary', { name: 'Inspector' }).getByRole('spinbutton', { name: 'Width', exact: true });
  const warnings = page.getByRole('button', { name: '1 warning' });
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await expect.poll(() => canvas.getAttribute('data-renders')).toBe('2');
  // The preview draws off screen; the next rounded rectangle it traces throws once.
  await page.evaluate(() => {
    const proto = OffscreenCanvasRenderingContext2D.prototype;
    const original = Object.getOwnPropertyDescriptor(proto, 'roundRect');
    Object.defineProperty(proto, 'roundRect', {
      configurable: true,
      value: () => {
        if (original) Object.defineProperty(proto, 'roundRect', original);
        throw new Error('draw failed');
      },
    });
  });
  await width.fill('300');
  await page.keyboard.press('Enter');
  await expect(warnings).toBeVisible();
  await warnings.click();
  await expect(page.getByText('This slide could not be drawn.', { exact: false })).toBeVisible();
  expect(await canvas.getAttribute('data-renders')).toBe('2');
  await page.getByRole('button', { name: /^Undo/ }).click();
  await expect.poll(() => canvas.getAttribute('data-renders')).toBe('3');
  await expect(warnings).toBeHidden();
  expect(errors).toEqual([]);
});
