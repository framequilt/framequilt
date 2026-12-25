import { rm } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { editorStore, launch, type Launched } from './launch';
import { perfLimit } from './limits';
import { canvasCorner, strayMove } from './pointer';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
});

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const tree = (page: Page) => page.getByRole('tree');
const row = (page: Page, name: string) => tree(page).getByRole('treeitem', { name: new RegExp(`^${name}, `) });
const names = async (page: Page) => (await editorStore(page)).evaluate((store) => store.getState().project.slides[0]?.layers.map((layer) => layer.name) ?? []);
const status = (page: Page) => page.getByTestId('announcement');

const threeShapes = async (page: Page) => {
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await page.getByRole('button', { name: 'Ellipse' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await (await editorStore(page)).evaluate((store) => {
    const top = store.getState().project.slides[0]?.layers[2];
    if (top) store.dispatch({ type: 'setLayerProps', layerIds: [top.id], patch: { name: 'Box' } });
  });
  await page.getByRole('tab', { name: 'Layers' }).click();
};

test('lists the layers top first and works by keyboard alone', async () => {
  launched = await launch();
  const { page } = launched;
  await threeShapes(page);
  await expect(tree(page).getByRole('treeitem')).toHaveText(['Box', 'Ellipse', 'Rectangle']);
  await row(page, 'Box').focus();
  await page.keyboard.press('ArrowDown');
  await expect(row(page, 'Ellipse')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(row(page, 'Ellipse')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('F2');
  const rename = tree(page).getByRole('textbox', { name: 'New name for Ellipse' });
  await rename.fill('Sun');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Sun')).toBeFocused();
  await page.keyboard.press(`${mod}+Shift+h`);
  await expect(row(page, 'Sun')).toHaveAccessibleName('Sun, shape, hidden');
  await page.keyboard.press(`${mod}+Shift+l`);
  await expect(row(page, 'Sun')).toHaveAccessibleName('Sun, shape, hidden, locked');
  await page.keyboard.press(`${mod}+Shift+l`);
  await page.keyboard.press(`${mod}+Shift+h`);
  await page.keyboard.press('Alt+ArrowUp');
  expect(await names(page)).toEqual(['Rectangle', 'Box', 'Sun']);
  await expect(status(page)).toHaveText('Sun moved to position 1 of 3');
  await expect(row(page, 'Sun')).toBeFocused();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press(`${mod}+g`);
  await expect(tree(page).getByRole('treeitem')).toHaveText(['Group', 'Sun', 'Box', 'Rectangle']);
  await expect(row(page, 'Group')).toHaveAttribute('aria-expanded', 'true');
  await row(page, 'Group').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(row(page, 'Group')).toHaveAttribute('aria-expanded', 'false');
  await expect(tree(page).getByRole('treeitem')).toHaveText(['Group', 'Rectangle']);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(row(page, 'Sun')).toBeFocused();
  await expect(row(page, 'Sun')).toHaveAttribute('aria-level', '2');
  await page.keyboard.press('ArrowLeft');
  await expect(row(page, 'Group')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Delete');
  await expect(status(page)).toHaveText('Group deleted');
  await expect(tree(page).getByRole('treeitem')).toHaveText(['Rectangle']);
  await expect(row(page, 'Rectangle')).toBeFocused();
  await page.getByRole('button', { name: 'Undo Delete' }).click();
  await expect(tree(page).getByRole('treeitem')).toHaveCount(4);
});

test('moves a layer into and out of a group by keyboard alone, one undo step each, keeping its place', async () => {
  launched = await launch();
  const { page } = launched;
  await threeShapes(page);
  const store = await editorStore(page);
  const boxOf = () => store.evaluate((editor) => editor.getState().project.slides[0]?.layers.find((layer) => layer.name === 'Box'));
  const before = await boxOf();
  await row(page, 'Ellipse').focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press(`${mod}+g`);
  await row(page, 'Box').focus();
  const rows = tree(page).getByRole('treeitem');
  await page.keyboard.press('Alt+ArrowDown');
  await expect(rows).toHaveText(['Group', 'Box', 'Ellipse', 'Rectangle']);
  await expect(row(page, 'Box')).toHaveAttribute('aria-level', '2');
  await expect(status(page)).toHaveText('Box moved into Group');
  await expect(row(page, 'Box')).toBeFocused();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(rows).toHaveText(['Group', 'Ellipse', 'Rectangle', 'Box']);
  await expect(row(page, 'Box')).toHaveAttribute('aria-level', '1');
  await expect(status(page)).toHaveText('Box moved out of Group');
  await page.keyboard.press('Alt+ArrowUp');
  await expect(row(page, 'Box')).toHaveAttribute('aria-level', '2');
  await expect(rows).toHaveText(['Group', 'Ellipse', 'Rectangle', 'Box']);
  await page.keyboard.press('Alt+ArrowDown');
  await expect(row(page, 'Box')).toHaveAttribute('aria-level', '1');
  await page.keyboard.press('Alt+ArrowRight');
  await expect(row(page, 'Box')).toHaveAttribute('aria-level', '2');
  expect(await boxOf()).toMatchObject({ x: before?.x, y: before?.y, w: before?.w, h: before?.h, rotation: before?.rotation });
  await page.getByRole('button', { name: 'Undo Reorder' }).click();
  await expect(row(page, 'Box')).toHaveAttribute('aria-level', '1');
  await row(page, 'Box').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move into group' }).click();
  await page.getByRole('menu', { name: 'Move into group' }).getByRole('menuitem', { name: 'Group' }).click();
  await expect(row(page, 'Box')).toHaveAttribute('aria-level', '2');
  await row(page, 'Box').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move out of group' }).click();
  await expect(row(page, 'Box')).toHaveAttribute('aria-level', '1');
  await expect(status(page)).toHaveText('Box moved out of Group');
});

test('extends and shrinks the selection from an anchor with Shift and the arrows, and follows quick key presses', async () => {
  launched = await launch();
  const { page } = launched;
  await threeShapes(page);
  await row(page, 'Box').focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(tree(page).locator('[aria-selected="true"]')).toHaveText(['Box', 'Ellipse', 'Rectangle']);
  await page.keyboard.press('Shift+ArrowUp');
  await expect(tree(page).locator('[aria-selected="true"]')).toHaveText(['Box', 'Ellipse']);
  await expect(row(page, 'Ellipse')).toBeFocused();
  await row(page, 'Box').focus();
  // Two presses inside one frame: the second must start from the row the first one reached.
  await page.evaluate(() => {
    for (let press = 0; press < 2; press += 1) document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
  });
  await expect(row(page, 'Rectangle')).toBeFocused();
});

test('shares one selection with the canvas and keeps it across sections', async () => {
  launched = await launch();
  const { page } = launched;
  await threeShapes(page);
  await row(page, 'Ellipse').click();
  await row(page, 'Rectangle').click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
  await expect(page.getByTestId('selection-status')).toHaveText('2 layers selected');
  await page.getByRole('tab', { name: 'Themes' }).click();
  await page.getByRole('button', { name: 'Hide inspector' }).click();
  await page.getByRole('button', { name: 'Show inspector' }).click();
  await page.getByRole('tab', { name: 'Layers' }).click();
  await expect(tree(page).locator('[aria-selected="true"]')).toHaveText(['Ellipse', 'Rectangle']);
  await page.keyboard.press(`${mod}+a`);
  await expect(tree(page).locator('[aria-selected="true"]')).toHaveCount(3);
});

test('toggles visibility and lock with the row buttons, which show their state by icon', async () => {
  launched = await launch();
  const { page } = launched;
  await threeShapes(page);
  await row(page, 'Box').hover();
  await page.getByRole('button', { name: 'Hide Box' }).click();
  await expect(page.getByRole('button', { name: 'Show Box' })).toBeVisible();
  await page.getByRole('button', { name: 'Lock Box' }).click();
  await expect(page.getByRole('button', { name: 'Unlock Box' })).toBeVisible();
  const store = await editorStore(page);
  expect(await store.evaluate((editor) => editor.getState().project.slides[0]?.layers[2])).toMatchObject({ hidden: true, locked: true });
});

test('drags a row to reorder and into a group, with a drop line while dragging', async () => {
  launched = await launch();
  const { page } = launched;
  await threeShapes(page);
  const drag = async (from: string, to: string, fraction: number, check?: () => Promise<void>) => {
    const a = await row(page, from).boundingBox();
    const b = await row(page, to).boundingBox();
    if (!a || !b) throw new Error('no row');
    await page.mouse.move(a.x + 40, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 40, a.y + a.height / 2 + 8, { steps: 2 });
    await page.mouse.move(b.x + 40, b.y + b.height * fraction, { steps: 4 });
    await check?.();
    await page.mouse.up();
  };
  await drag('Rectangle', 'Box', 0.1, async () => {
    await expect(row(page, 'Box')).toHaveAttribute('data-drop', 'above');
  });
  expect(await names(page)).toEqual(['Ellipse', 'Box', 'Rectangle']);
  await page.getByRole('button', { name: 'Undo Reorder' }).click();
  await row(page, 'Ellipse').click();
  await row(page, 'Rectangle').click({ modifiers: ['Shift'] });
  await page.getByRole('toolbar', { name: 'Layer tools' }).getByRole('button', { name: 'Group', exact: true }).click();
  await drag('Box', 'Group', 0.5, async () => {
    await expect(row(page, 'Group')).toHaveAttribute('data-drop', 'into');
  });
  await expect(row(page, 'Box')).toHaveAttribute('aria-level', '2');
  await expect(tree(page).getByRole('treeitem')).toHaveText(['Group', 'Box', 'Ellipse', 'Rectangle']);
});

// The move without a button releases pointer capture; a drag that misses its release keeps marking drops under a hovering pointer.
test('ends a row drag released outside the layers panel after a move without a pressed button', async () => {
  launched = await launch();
  const { page } = launched;
  await threeShapes(page);
  const before = await names(page);
  const a = await row(page, 'Rectangle').boundingBox();
  const b = await row(page, 'Box').boundingBox();
  const canvas = await page.locator('main.canvas').boundingBox();
  if (!a || !b || !canvas) throw new Error('no row');
  await page.mouse.move(a.x + 40, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y + a.height / 2 + 8, { steps: 2 });
  await page.mouse.move(b.x + 40, b.y + b.height * 0.1, { steps: 4 });
  await expect(row(page, 'Box')).toHaveAttribute('data-drop', 'above');
  await strayMove(page, await canvasCorner(page));
  // Below every row, so the release marks no drop.
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height - 20, { steps: 4 });
  await page.mouse.up();
  await page.mouse.move(b.x + 40, b.y + b.height * 0.1);
  await expect(tree(page).locator('[data-drop]')).toHaveCount(0);
  expect(await names(page)).toEqual(before);
});

test('copies a layer to another slide from the row menu', async () => {
  launched = await launch();
  const { page } = launched;
  await threeShapes(page);
  await page.getByRole('button', { name: 'Add slide', exact: true }).click();
  await page.locator('[role="option"]').first().click();
  await page.getByRole('tab', { name: 'Layers' }).click();
  await row(page, 'Box').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy to slide' }).click();
  await page.getByRole('menuitem', { name: 'Slide 2' }).click();
  await expect(status(page)).toHaveText('Copied to Slide 2');
  const store = await editorStore(page);
  expect(await store.evaluate((editor) => editor.getState().project.slides[1]?.layers.map((layer) => layer.name))).toEqual(['Box']);
});

test('measures select and reorder time with 200 layers on a slide', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await (await editorStore(page)).evaluate((store) => {
    const first = store.getState().project.slides[0]?.layers[0];
    if (first?.type !== 'shape') return;
    for (let index = 1; index < 200; index += 1) store.dispatch({ type: 'addLayer', layer: { ...first, id: crypto.randomUUID(), name: `Layer ${String(index)}`, x: index } });
  });
  await page.getByRole('tab', { name: 'Layers' }).click();
  await expect(tree(page).getByRole('treeitem')).toHaveCount(200);
  const timed = (key: string) =>
    page.evaluate(
      (pressed) =>
        new Promise<number>((resolve) => {
          const start = performance.now();
          document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: pressed, altKey: pressed === 'ArrowDown', bubbles: true, cancelable: true }));
          requestAnimationFrame(() => {
            setTimeout(() => {
              resolve(performance.now() - start);
            });
          });
        }),
      key,
    );
  await row(page, 'Layer 199').focus();
  const select: number[] = [];
  const reorder: number[] = [];
  for (let run = 0; run < 5; run += 1) select.push(await timed(' '));
  for (let run = 0; run < 5; run += 1) reorder.push(await timed('ArrowDown'));
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[2] ?? 0;
  console.log(`200 layers: select ms median ${median(select).toFixed(1)}, worst ${Math.max(...select).toFixed(1)}; reorder ms median ${median(reorder).toFixed(1)}, worst ${Math.max(...reorder).toFixed(1)}`);
  expect(await names(page).then((all) => all.indexOf('Layer 199'))).toBe(194);
  expect(median(select)).toBeLessThan(perfLimit(100, 'time'));
  expect(median(reorder)).toBeLessThan(perfLimit(100, 'time'));
});
