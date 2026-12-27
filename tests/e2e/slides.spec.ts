import { expect, test, type Page } from '@playwright/test';
import { holdKey } from './keys';
import { close, editorStore, launch, type Launched } from './launch';
import { canvasCorner, strayMove } from './pointer';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

const slideNames = async (page: Page) => (await editorStore(page)).evaluate((store) => store.getState().project.slides.map((slide) => slide.name));
const currentSlide = (page: Page) => page.locator('[role="option"][aria-current="true"]');
const options = (page: Page) => page.getByRole('listbox', { name: 'Slides' }).getByRole('option');
const undo = (page: Page) => page.getByRole('button', { name: /^Undo/ });
const announcement = (page: Page) => page.getByTestId('announcement');

const slideMenu = async (page: Page, index: number, item: string) => {
  await page.getByTestId('slide-caption').nth(index).click({ button: 'right' });
  await page.getByRole('menu', { name: 'Slide actions' }).getByRole('menuitem', { name: item }).click();
};

const addSlides = async (page: Page, count: number) => {
  await (await editorStore(page)).evaluate((store, total) => {
    for (let index = 0; index < total; index += 1) store.dispatch({ type: 'addSlide', name: `Slide ${String(index + 2)}` });
  }, count);
};

test('adds, duplicates, renames and deletes slides from the slide menu, each one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await slideMenu(page, 0, 'Add slide');
  expect(await slideNames(page)).toEqual(['Slide 1', 'Slide 2']);
  await expect(undo(page)).toHaveAccessibleName('Undo Add slide');
  await slideMenu(page, 0, 'Duplicate slide');
  expect(await slideNames(page)).toHaveLength(3);
  expect(await slideNames(page)).toEqual(['Slide 1', 'Slide 1 copy', 'Slide 2']);
  await expect(undo(page)).toHaveAccessibleName('Undo Duplicate slide');
  await slideMenu(page, 0, 'Rename slide');
  await page.getByRole('textbox', { name: 'New name for Slide 1' }).fill('Welcome');
  await page.keyboard.press('Enter');
  expect((await slideNames(page))[0]).toBe('Welcome');
  await expect(undo(page)).toHaveAccessibleName('Undo Rename slide');
  await slideMenu(page, 0, 'Delete slide');
  await expect(announcement(page)).toHaveText('Welcome deleted');
  expect(await slideNames(page)).toHaveLength(2);
  await expect(currentSlide(page)).toBeFocused();
  for (const length of [3, 3, 2, 1]) {
    await undo(page).click();
    expect(await slideNames(page)).toHaveLength(length);
  }
  expect(await slideNames(page)).toEqual(['Slide 1']);
});

test('focuses the next slide after a delete, the previous one after the last, and the current one when undo takes the focused slide', async () => {
  launched = await launch();
  const { page } = launched;
  const slides = page.getByRole('listbox', { name: 'Slides' }).getByRole('option');
  for (let count = 0; count < 3; count += 1) await page.getByRole('button', { name: 'Add slide', exact: true }).click();
  await expect(slides).toHaveCount(4);
  await slides.last().click();
  await slides.last().focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(slides).toHaveCount(3);
  await expect(currentSlide(page)).toBeFocused();
  for (const [index, name] of [[1, 'Slide 3'], [1, 'Slide 1']] as const) {
    const left = (await slides.count()) - 1;
    await page.getByTestId('slide-caption').nth(index).click({ button: 'right' });
    await page.keyboard.press('End');
    await holdKey(page, 'Enter');
    await expect(slides).toHaveCount(left);
    await expect(currentSlide(page)).toBeFocused();
    await expect(currentSlide(page)).toHaveAccessibleName(new RegExp(`^${name},`));
  }
});

test('never deletes the last slide', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByTestId('slide-caption').first().click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Delete slide' })).toHaveAttribute('aria-disabled', 'true');
});

test('renames with F2 and writes notes in the popover', async () => {
  launched = await launch();
  const { page } = launched;
  await currentSlide(page).focus();
  await page.keyboard.press('F2');
  await page.keyboard.type('Intro');
  await page.keyboard.press('Enter');
  await expect(currentSlide(page)).toHaveAccessibleName('Intro, slide 1 of 1');
  await expect(currentSlide(page)).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Notes…' }).click();
  const notes = page.getByRole('dialog', { name: 'Notes for Intro' });
  await notes.getByRole('textbox').fill('Show the onboarding');
  await notes.getByRole('button', { name: 'Done' }).click();
  await expect(notes).toBeHidden();
  const store = await editorStore(page);
  expect(await store.evaluate((editor) => editor.getState().project.slides[0]?.notes)).toBe('Show the onboarding');
  await expect(page.getByRole('button', { name: 'Notes for Intro' })).toBeAttached();
  await expect(undo(page)).toHaveAccessibleName('Undo Slide notes');
});

test('reorders slides with Alt and the arrows, and by dragging the caption with a drop line', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 2);
  await options(page).first().focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Alt+ArrowRight');
  expect(await slideNames(page)).toEqual(['Slide 2', 'Slide 1', 'Slide 3']);
  await expect(announcement(page)).toHaveText('Slide moved to position 2 of 3');
  await expect(currentSlide(page)).toHaveAccessibleName('Slide 1, slide 2 of 3');
  await undo(page).click();
  expect(await slideNames(page)).toEqual(['Slide 1', 'Slide 2', 'Slide 3']);
  await page.getByRole('button', { name: 'Fit slide' }).click();
  const from = await page.getByTestId('slide-caption').nth(0).boundingBox();
  const to = await page.getByTestId('slide-caption').nth(2).boundingBox();
  if (!from || !to) throw new Error('no caption');
  await page.mouse.move(from.x + 20, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + from.height / 2, { steps: 2 });
  await page.mouse.move(to.x + to.width - 5, to.y + to.height / 2, { steps: 6 });
  await expect(page.getByTestId('slide-drop-line')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('slide-drop-line')).toHaveCount(0);
  expect(await slideNames(page)).toEqual(['Slide 2', 'Slide 3', 'Slide 1']);
  await expect(undo(page)).toHaveAccessibleName('Undo Reorder slides');
  await undo(page).click();
  expect(await slideNames(page)).toEqual(['Slide 1', 'Slide 2', 'Slide 3']);
});

// The move without a button releases pointer capture, so the release over a slide reaches the drag only if it follows the pointer.
test('drops a dragged caption where the pointer is released over a slide after a move without a pressed button', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 2);
  await options(page).first().focus();
  await page.keyboard.press('Home');
  await page.getByRole('button', { name: 'Fit slide' }).click();
  const canvas = await page.locator('main.canvas').boundingBox();
  if (!canvas) throw new Error('no canvas');
  const captions = page.getByTestId('slide-caption');
  // Zoomed out until the third slide is in the canvas, so the release lands inside the window at every window size.
  const thirdInView = async () => {
    const box = await captions.nth(2).boundingBox();
    return !!box && box.x + box.width <= canvas.x + canvas.width - 10;
  };
  for (let step = 0; step < 10 && !(await thirdInView()); step += 1) await page.getByRole('button', { name: 'Zoom out' }).click();
  const from = await captions.nth(0).boundingBox();
  const to = await captions.nth(2).boundingBox();
  const third = await page.locator('.slide-frame').nth(2).boundingBox();
  if (!from || !to || !third) throw new Error('no caption');
  const press = { x: from.x + 20, y: from.y + from.height / 2 };
  const drop = { x: to.x + to.width - 5, y: third.y + third.height / 2 };
  expect(press.x, 'press point inside the canvas').toBeGreaterThan(canvas.x);
  expect(drop.x, 'drop point inside the canvas').toBeLessThan(canvas.x + canvas.width);
  await page.mouse.move(press.x, press.y);
  await page.mouse.down();
  await page.mouse.move(press.x + 20, press.y, { steps: 2 });
  await strayMove(page, await canvasCorner(page));
  await page.mouse.move(drop.x, drop.y, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId('slide-drop-line')).toHaveCount(0);
  expect(await slideNames(page)).toEqual(['Slide 2', 'Slide 3', 'Slide 1']);
});

test('picks several slides with Shift and Ctrl or Cmd, then duplicates, moves and deletes them together', async () => {
  launched = await launch();
  const { page } = launched;
  await addSlides(page, 3);
  for (let step = 0; step < 6; step += 1) await page.getByRole('button', { name: 'Zoom out' }).click();
  const captions = page.getByTestId('slide-caption');
  const pickThree = async () => {
    await currentSlide(page).focus();
    await page.keyboard.press('Home');
    await captions.nth(0).click();
    await captions.nth(1).click({ modifiers: ['Shift'] });
    await captions.nth(2).click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
    await expect(page.locator('[role="option"][aria-selected="true"]')).toHaveCount(3);
    await captions.nth(0).click({ button: 'right' });
  };
  await pickThree();
  await page.getByRole('menuitem', { name: 'Duplicate 3 slides' }).click();
  expect(await slideNames(page)).toHaveLength(7);
  expect(await slideNames(page)).toEqual(['Slide 1', 'Slide 1 copy', 'Slide 2', 'Slide 2 copy', 'Slide 3', 'Slide 3 copy', 'Slide 4']);
  await undo(page).click();
  await pickThree();
  await page.getByRole('menuitem', { name: 'Move 3 slides right' }).click();
  expect(await slideNames(page)).toEqual(['Slide 4', 'Slide 1', 'Slide 2', 'Slide 3']);
  await expect(announcement(page)).toHaveText('3 slides moved');
  await undo(page).click();
  expect(await slideNames(page)).toEqual(['Slide 1', 'Slide 2', 'Slide 3', 'Slide 4']);
  await pickThree();
  await page.getByRole('menuitem', { name: 'Delete 3 slides' }).click();
  expect(await slideNames(page)).toEqual(['Slide 4']);
  await expect(announcement(page)).toHaveText('3 slides deleted');
  await undo(page).click();
  expect(await slideNames(page)).toHaveLength(4);
});

test('warns without blocking when the size group has more than 10 slides', async () => {
  launched = await launch();
  const { page } = launched;
  const count = page.getByTestId('slide-count');
  await addSlides(page, 9);
  await expect(count).toHaveText('10 slides');
  await expect(count).not.toHaveAttribute('data-over');
  await page.getByRole('button', { name: 'Add slide', exact: true }).click();
  await expect(count).toHaveAttribute('data-over', 'true');
  await expect(count).toContainText('11 slides');
  await expect(count).toContainText('This size has more than 10 slides');
  await page.getByRole('button', { name: 'Add slide', exact: true }).click();
  expect(await slideNames(page)).toHaveLength(12);
});

test('switches the size group from the top bar, showing that group’s slides and label', async () => {
  launched = await launch();
  const { page } = launched;
  await (await editorStore(page)).evaluate((store) => {
    const first = store.getState().project.sizeGroups[0];
    if (!first) return;
    store.dispatch({ type: 'addSizeGroup', group: { label: 'Tablet', designSpace: first.designSpace, targetSizeIds: first.targetSizeIds }, slideName: 'Tablet 1' });
  });
  const switcher = page.getByRole('button', { name: /^Size group:/ });
  await expect(switcher).toHaveAccessibleName('Size group: Tablet');
  await expect(options(page)).toHaveCount(1);
  await expect(page.locator('.slide-group')).toHaveText('Tablet');
  await switcher.click();
  const menu = page.getByRole('menu', { name: 'Size group' });
  await expect(menu.getByRole('menuitemradio', { name: 'Tablet' })).toBeFocused();
  await expect(menu.getByRole('menuitemradio', { name: 'Tablet' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(switcher).toBeFocused();
  await expect(switcher).not.toHaveAccessibleName('Size group: Tablet');
  await expect(options(page)).toHaveCount(1);
  await expect(options(page)).toHaveAccessibleName('Slide 1, slide 1 of 1');
});

test('shows at least 8 characters of a slide name at the minimum window size', async () => {
  launched = await launch();
  const { app, page } = launched;
  await (await editorStore(page)).evaluate((store) => {
    const slide = store.getState().project.slides[0];
    if (slide) store.dispatch({ type: 'renameSlide', slideId: slide.id, name: 'Onboarding' });
  });
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1100, 700);
  });
  await expect.poll(() => page.evaluate(() => window.outerWidth)).toBe(1100);
  await page.getByRole('button', { name: 'Fit slide' }).click();
  const name = page.locator('.slide-name').first();
  await expect(name).toHaveText('Onboarding');
  // Share of the ten characters that is not cut off.
  const shown = await name.evaluate((node) => (node.clientWidth / node.scrollWidth) * 10);
  expect(shown).toBeGreaterThanOrEqual(8);
});
