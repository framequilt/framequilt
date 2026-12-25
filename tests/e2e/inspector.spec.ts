import { rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { editorStore, launch, type Launched } from './launch';
import { canvasCorner, strayMove } from './pointer';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
});

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });
const field = (page: Page, name: string) => inspector(page).getByRole('spinbutton', { name, exact: true });
const layers = async (page: Page) => (await editorStore(page)).evaluate((store) => store.getState().project.slides[0]?.layers ?? []);
const undo = (page: Page) => page.getByRole('button', { name: /^Undo/ });

const addShapes = async (page: Page, ...names: ('Rectangle' | 'Ellipse')[]) => {
  await page.getByRole('tab', { name: 'Elements' }).click();
  for (const name of names) await page.getByRole('button', { name }).click();
};

test('shows the empty state with nothing selected and the fields with a layer selected', async () => {
  launched = await launch();
  const { page } = launched;
  await expect(inspector(page).getByText('Nothing selected')).toBeVisible();
  await addShapes(page, 'Rectangle');
  await expect(inspector(page).getByText('Nothing selected')).toBeHidden();
  await expect(inspector(page).getByText('One shape selected')).toBeVisible();
  const [rect] = await layers(page);
  await expect(field(page, 'Width')).toHaveValue(String(rect?.w));
});

test('resizes and rotates from the keyboard, one undo step per typed value', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const [before] = await layers(page);
  await field(page, 'Width').fill('300');
  await page.keyboard.press('Enter');
  await field(page, 'Height').fill('200px');
  await page.keyboard.press('Tab');
  await field(page, 'Rotation').focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+ArrowUp');
  const [after] = await layers(page);
  expect(after).toMatchObject({ w: 300, h: 200, rotation: 11 });
  await expect(undo(page)).toHaveAccessibleName('Undo Rotate');
  await undo(page).click();
  expect((await layers(page))[0]?.rotation).toBe(0);
  await undo(page).click();
  expect((await layers(page))[0]).toMatchObject({ w: 300, h: before?.h });
  await undo(page).click();
  expect((await layers(page))[0]).toMatchObject({ w: before?.w });
  await field(page, 'Rotation').fill('270');
  await page.keyboard.press('Enter');
  expect((await layers(page))[0]?.rotation).toBe(-90);
  await expect(field(page, 'Rotation')).toHaveValue('-90');
});

test('drags a field label as one undo step, resets on double-click and clamps to the range', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const label = inspector(page).locator('label', { hasText: /^Opacity$/ });
  const box = await label.boundingBox();
  if (!box) throw new Error('no label');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) await page.mouse.move(box.x + box.width / 2 - step * 4, box.y + box.height / 2);
  await page.mouse.up();
  await expect(field(page, 'Opacity')).toHaveValue('80');
  await expect(inspector(page).getByRole('slider', { name: 'Opacity slider', exact: true })).toHaveValue('80');
  await undo(page).click();
  expect((await layers(page))[0]?.opacity).toBe(1);
  await field(page, 'Opacity').fill('250');
  await page.keyboard.press('Enter');
  expect((await layers(page))[0]?.opacity).toBe(1);
  await field(page, 'Opacity').fill('40');
  await page.keyboard.press('Enter');
  await label.dblclick();
  await expect(field(page, 'Opacity')).toHaveValue('100');
  await field(page, 'Rotation').focus();
  await field(page, 'Rotation').hover();
  await page.mouse.wheel(0, -100);
  await expect(field(page, 'Rotation')).toHaveValue('1');
  // Shift turns the wheel sideways on macOS; the step still counts, ten at a time.
  await page.keyboard.down('Shift');
  await page.mouse.wheel(-100, 0);
  await page.keyboard.up('Shift');
  await expect(field(page, 'Rotation')).toHaveValue('11');
});

// The move without a button releases pointer capture, and the last steps leave the label.
test('keeps a field label drag to its full distance when a move without a pressed button arrives in the middle', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const box = await inspector(page).locator('label', { hasText: /^Opacity$/ }).boundingBox();
  if (!box) throw new Error('no label');
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) {
    await page.mouse.move(start.x - step * 4, start.y);
    if (step === 5) await strayMove(page, await canvasCorner(page));
  }
  await page.mouse.up();
  await expect(field(page, 'Opacity')).toHaveValue('80');
  await undo(page).click();
  expect((await layers(page))[0]?.opacity).toBe(1);
});

test('shows mixed values for several layers and applies a typed value to all of them', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle', 'Ellipse');
  const store = await editorStore(page);
  await store.evaluate((editor) => {
    const [a] = editor.getState().project.slides[0]?.layers ?? [];
    if (a) editor.dispatch({ type: 'resizeLayer', layerId: a.id, x: a.x, y: a.y, w: a.w + 50, h: a.h });
  });
  await page.keyboard.press(`${mod}+a`);
  await expect(inspector(page).getByText('2 layers selected')).toBeVisible();
  await expect(field(page, 'Width')).toHaveAttribute('placeholder', 'Mixed');
  await expect(field(page, 'Width')).toHaveValue('');
  await field(page, 'Width').fill('120');
  await page.keyboard.press('Enter');
  expect((await layers(page)).map((layer) => layer.w)).toEqual([120, 120]);
  await expect(field(page, 'Width')).toHaveValue('120');
  await undo(page).click();
  expect(new Set((await layers(page)).map((layer) => layer.w)).size).toBe(2);
});

test('renames a layer from the name field', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Ellipse');
  const name = inspector(page).getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('Sun');
  await page.keyboard.press('Enter');
  expect((await layers(page))[0]?.name).toBe('Sun');
  await expect(undo(page)).toHaveAccessibleName('Undo Rename layer');
});

test('keeps the editor keys working after the opacity slider is dragged', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const slider = inspector(page).getByRole('slider', { name: 'Opacity slider' });
  const box = await slider.boundingBox();
  if (!box) throw new Error('no slider');
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
  await expect(slider).toBeFocused();
  const clicked = (await layers(page))[0];
  expect(clicked?.opacity).toBeLessThan(1);
  // The slider keeps its own arrow keys; they do not nudge the layer.
  await page.keyboard.press('ArrowRight');
  const stepped = (await layers(page))[0];
  expect(stepped?.x).toBe(clicked?.x);
  expect(stepped?.opacity).toBeGreaterThan(clicked?.opacity ?? 1);
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect((await layers(page))[0]?.opacity).toBe(1);
  await page.keyboard.press(`${mod}+d`);
  expect(await layers(page)).toHaveLength(2);
  await page.keyboard.press(`${mod}+c`);
  await page.keyboard.press(`${mod}+v`);
  expect(await layers(page)).toHaveLength(3);
  await expect.poll(() => launched?.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('edit.undo')?.enabled)).toBe(true);
  await launched.app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()?.getMenuItemById('edit.undo')?.click();
  });
  await expect.poll(async () => (await layers(page)).length).toBe(2);
});

for (const theme of ['dark', 'light'] as const) {
  test(`keeps the Mixed placeholder of the name field at 4.5:1 contrast or more in ${theme}`, async () => {
    launched = await launch();
    const { page } = launched;
    await page.emulateMedia({ colorScheme: theme });
    await addShapes(page, 'Rectangle', 'Ellipse');
    await page.keyboard.press(`${mod}+a`);
    const input = inspector(page).getByRole('textbox', { name: 'Name', exact: true });
    await expect(input).toHaveAttribute('placeholder', 'Mixed');
    const ratio = await input.evaluate((node) => {
      const rgb = (colour: string): number[] => (colour.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const luminance = ([r = 0, g = 0, b = 0]: number[]): number => {
        const channel = (value: number): number => {
          const c = value / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      };
      let back: Element | null = node;
      while (back && getComputedStyle(back).backgroundColor === 'rgba(0, 0, 0, 0)') back = back.parentElement;
      const [high, low] = [luminance(rgb(getComputedStyle(node, '::placeholder').color)), luminance(rgb(getComputedStyle(back ?? document.body).backgroundColor))].sort((a, b) => b - a);
      return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
    });
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });
}

test('flips the selection horizontally and vertically, one undo step per press', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const horizontal = inspector(page).getByRole('button', { name: 'Flip horizontal' });
  const vertical = inspector(page).getByRole('button', { name: 'Flip vertical' });
  await expect(horizontal).toHaveAttribute('aria-pressed', 'false');
  await horizontal.click();
  await expect(horizontal).toHaveAttribute('aria-pressed', 'true');
  await vertical.click();
  await expect(vertical).toHaveAttribute('aria-pressed', 'true');
  expect((await layers(page))[0]).toMatchObject({ flipX: true, flipY: true });
  await expect(undo(page)).toHaveAccessibleName('Undo Flip vertical');
  await undo(page).click();
  await expect(vertical).toHaveAttribute('aria-pressed', 'false');
  expect((await layers(page))[0]).toMatchObject({ flipX: true });
  expect((await layers(page))[0]?.flipY).toBeUndefined();
  await undo(page).click();
  await expect(horizontal).toHaveAttribute('aria-pressed', 'false');
  expect((await layers(page))[0]?.flipX).toBeUndefined();
  await horizontal.click();
  await horizontal.click();
  expect((await layers(page))[0]?.flipX).toBe(false);
});
