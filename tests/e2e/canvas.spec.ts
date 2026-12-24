import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launch, root, type Launched } from './launch';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
});

const shotsDir = join(root, 'test-results/canvas-shots');

const slides = (page: Page) => page.getByRole('listbox', { name: 'Slides' }).getByRole('option');
const slideCanvas = (page: Page, index = 0) => page.locator('canvas.slide-canvas').nth(index);

const rendersOf = async (page: Page): Promise<number[]> =>
  page.locator('canvas.slide-canvas').evaluateAll((canvases) => canvases.map((canvas) => Number((canvas as HTMLCanvasElement).dataset['renders'] ?? 0)));

// Counts pixels that differ from the white blank background, and hashes all bytes so two reads can be compared.
const pixelsOf = (page: Page, index = 0) =>
  slideCanvas(page, index).evaluate((node) => {
    const canvas = node as HTMLCanvasElement;
    const data = canvas.getContext('2d', { willReadFrequently: true })?.getImageData(0, 0, canvas.width, canvas.height).data ?? new Uint8ClampedArray();
    let coloured = 0;
    let hash = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) coloured += 1;
      hash = (Math.imul(hash, 31) + (data[i] ?? 0) + (data[i + 1] ?? 0) * 7 + (data[i + 2] ?? 0) * 13) | 0;
    }
    return { coloured, hash, width: canvas.width, height: canvas.height };
  });

const rendered = async (page: Page, index = 0, atLeast = 1): Promise<void> => {
  await expect.poll(async () => (await rendersOf(page))[index] ?? 0).toBeGreaterThanOrEqual(atLeast);
};

const settle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );

const clickMenu = (launchedApp: Launched, id: string) =>
  launchedApp.app.evaluate(({ Menu }, itemId) => {
    Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click();
  }, id);

const menuItem = (launchedApp: Launched, id: string) =>
  launchedApp.app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);
    return { enabled: item?.enabled, label: item?.label };
  }, id);

test('shows the blank project as one rendered slide', async () => {
  launched = await launch();
  const { page } = launched;
  await expect(slides(page)).toHaveCount(1);
  await expect(slides(page).first()).toHaveAttribute('aria-selected', 'true');
  await expect(slides(page).first()).toHaveAccessibleName('Slide 1, slide 1 of 1');
  await rendered(page);
  const pixels = await pixelsOf(page);
  expect(pixels.width).toBeGreaterThan(0);
  expect(pixels.coloured).toBe(0);
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('Untitled project');
  await expect(page.getByRole('status').filter({ hasText: 'No unsaved changes' })).toBeVisible();
});

test('adds a slide, makes it current and switches back by click', async () => {
  launched = await launch();
  const { page } = launched;
  await rendered(page);
  await page.getByRole('button', { name: 'Add slide', exact: true }).click();
  await expect(slides(page)).toHaveCount(2);
  await expect(slides(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(slides(page).nth(1)).toHaveAccessibleName('Slide 2, slide 2 of 2');
  await slides(page).first().click();
  await expect(slides(page).first()).toHaveAttribute('aria-selected', 'true');
  await expect(slides(page).nth(1)).toHaveAttribute('aria-selected', 'false');
  await expect(page.getByRole('status').filter({ hasText: 'Unsaved changes' })).toBeVisible();
});

test('adds text and a rectangle that draw on the current slide', async () => {
  launched = await launch();
  const { page } = launched;
  await rendered(page);
  await page.getByRole('tab', { name: 'Text' }).click();
  await page.getByRole('button', { name: 'Add text' }).click();
  await rendered(page, 0, 2);
  const withText = await pixelsOf(page);
  expect(withText.coloured).toBeGreaterThan(0);

  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await rendered(page, 0, 3);
  expect((await pixelsOf(page)).coloured).toBeGreaterThan(withText.coloured);
  await page.getByRole('button', { name: 'Ellipse' }).click();
  await rendered(page, 0, 4);
});

test('undoes and redoes through the buttons, the keyboard and the menu', async () => {
  launched = await launch();
  const { page } = launched;
  await rendered(page);
  const undo = page.getByRole('button', { name: /^Undo/ });
  const redo = page.getByRole('button', { name: /^Redo/ });
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  expect(await menuItem(launched, 'edit.undo')).toEqual({ enabled: false, label: 'Undo' });

  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await expect(undo).toHaveAccessibleName('Undo Add layer');
  await expect(undo).toHaveAttribute('title', 'Undo Add layer');
  await expect(undo).toBeEnabled();
  await expect.poll(() => menuItem(launched as Launched, 'edit.undo')).toEqual({ enabled: true, label: 'Undo Add layer' });
  await rendered(page, 0, 2);
  const drawn = await pixelsOf(page);
  expect(drawn.coloured).toBeGreaterThan(0);

  await undo.click();
  await rendered(page, 0, 3);
  expect((await pixelsOf(page)).coloured).toBe(0);
  await expect(redo).toHaveAccessibleName('Redo Add layer');
  await redo.click();
  await rendered(page, 0, 4);
  expect((await pixelsOf(page)).hash).toBe(drawn.hash);

  await page.getByRole('button', { name: 'Rectangle' }).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await rendered(page, 0, 5);
  expect((await pixelsOf(page)).coloured).toBe(0);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await rendered(page, 0, 6);
  expect((await pixelsOf(page)).hash).toBe(drawn.hash);

  await clickMenu(launched, 'edit.undo');
  await rendered(page, 0, 7);
  expect((await pixelsOf(page)).coloured).toBe(0);
  await expect.poll(() => menuItem(launched as Launched, 'edit.redo')).toEqual({ enabled: true, label: 'Redo Add layer' });
  await clickMenu(launched, 'edit.redo');
  await rendered(page, 0, 8);
  expect((await pixelsOf(page)).hash).toBe(drawn.hash);
});

test('tells the menu to ignore only the undo and redo keys the page handles', async () => {
  launched = await launch();
  const { app, page } = launched;
  await rendered(page);
  const calls = await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]?.webContents;
    if (!contents) throw new Error('no window');
    const recorded: boolean[] = [];
    const original = contents.setIgnoreMenuShortcuts.bind(contents);
    contents.setIgnoreMenuShortcuts = (ignore: boolean) => {
      recorded.push(ignore);
      original(ignore);
    };
    type Modifiers = NonNullable<Electron.InputEvent['modifiers']>;
    const command: Modifiers = [process.platform === 'darwin' ? 'meta' : 'control'];
    const press = (keyCode: string, modifiers: Modifiers) => {
      contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    };
    press('Z', command);
    press('Z', [...command, 'shift']);
    press('S', command);
    press('A', []);
    contents.setIgnoreMenuShortcuts = original;
    return recorded;
  });
  expect(calls).toEqual([true, true, false, false]);
});

test('undoes typing in a text field without touching the project history', async () => {
  launched = await launch();
  const { page } = launched;
  await rendered(page);
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await rendered(page, 0, 2);
  const name = page.getByRole('textbox', { name: 'Project name' });
  await name.click();
  await name.press('End');
  await page.keyboard.type(' draft');
  await expect(name).toHaveValue('Untitled project draft');
  // The menu items stay usable for the field even though only one project step exists.
  await expect.poll(() => menuItem(launched as Launched, 'edit.redo')).toEqual({ enabled: true, label: 'Redo' });
  expect(await menuItem(launched, 'edit.undo')).toEqual({ enabled: true, label: 'Undo' });

  await page.keyboard.press('ControlOrMeta+z');
  await expect(name).toHaveValue('Untitled project');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(name).toHaveValue('Untitled project draft');
  await clickMenu(launched, 'edit.undo');
  await expect(name).toHaveValue('Untitled project');

  await name.press('Escape');
  await expect(page.getByRole('button', { name: 'Undo Add layer' })).toBeEnabled();
  await expect(page.getByRole('button', { name: /^Redo/ })).toBeDisabled();
  expect(await rendersOf(page)).toEqual([2]);
  expect((await pixelsOf(page)).coloured).toBeGreaterThan(0);
});

test('zooms in, out and to fit without changing the project', async () => {
  launched = await launch();
  const { page } = launched;
  await rendered(page);
  const frame = page.locator('.slide-frame').first();
  const zoomLevel = page.getByRole('button', { name: /^Zoom \d+%, reset to 100%$/ });
  const width = async () => (await frame.boundingBox())?.width ?? 0;
  const fitted = await width();

  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(width).toBeGreaterThan(fitted);
  await zoomLevel.click();
  await expect(zoomLevel).toHaveText('100%');
  const atHundred = await width();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect(zoomLevel).toHaveText('75%');
  expect(await width()).toBeCloseTo(atHundred * 0.75, 0);
  await expect(page.getByRole('status').filter({ hasText: 'Zoom 75%' })).toBeAttached();

  await clickMenu(launched, 'view.zoomIn');
  await expect(zoomLevel).toHaveText('100%');
  await clickMenu(launched, 'view.zoomOut');
  await expect(zoomLevel).toHaveText('75%');
  await clickMenu(launched, 'view.zoomFit');
  await expect.poll(width).toBeCloseTo(fitted, 0);
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByRole('button', { name: 'Fit slide' }).click();
  await expect.poll(width).toBeCloseTo(fitted, 0);

  const canvas = await page.locator('main.canvas').boundingBox();
  const box = await frame.boundingBox();
  if (!canvas || !box) throw new Error('missing boxes');
  expect(box.x).toBeGreaterThanOrEqual(canvas.x);
  expect(box.y).toBeGreaterThanOrEqual(canvas.y);
  expect(box.x + box.width).toBeLessThanOrEqual(canvas.x + canvas.width);
  expect(box.y + box.height).toBeLessThanOrEqual(canvas.y + canvas.height);

  // A view change is not an edit: there is nothing to undo and nothing unsaved.
  await expect(page.getByRole('button', { name: /^Undo/ })).toBeDisabled();
  await expect(page.getByRole('status').filter({ hasText: 'No unsaved changes' })).toBeVisible();
});

test('zooms with Ctrl and the wheel about the pointer and pans with the wheel', async () => {
  launched = await launch();
  const { page } = launched;
  await rendered(page);
  const frame = page.locator('.slide-frame').first();
  const before = await frame.boundingBox();
  if (!before) throw new Error('no frame');
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await frame.boundingBox())?.width ?? 0).toBeGreaterThan(before.width);
  const zoomed = await frame.boundingBox();
  if (!zoomed) throw new Error('no frame');
  expect(zoomed.x + zoomed.width / 2).toBeCloseTo(before.x + before.width / 2, 0);

  await page.mouse.wheel(40, 0);
  await expect.poll(async () => (await frame.boundingBox())?.x ?? 0).toBeCloseTo(zoomed.x - 40, 0);
});

test('shows and hides rulers and safe-area guides without changing slide pixels', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Ellipse' }).click();
  await rendered(page, 0, 2);
  await settle(page);
  const before = await pixelsOf(page);
  const renders = await rendersOf(page);
  const toggle = page.getByRole('button', { name: 'Rulers and safe-area guides' });

  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('ruler-x')).toBeVisible();
  await expect(page.getByTestId('ruler-y')).toBeVisible();
  await expect(page.getByTestId('safe-area')).toHaveCount(1);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('ruler-x')).toHaveCount(0);
  await expect(page.getByTestId('safe-area')).toHaveCount(0);
  await settle(page);
  expect(await pixelsOf(page)).toEqual(before);
  expect(await rendersOf(page)).toEqual(renders);

  await clickMenu(launched, 'view.toggleGuides');
  await expect(page.getByTestId('ruler-x')).toBeVisible();
  await expect(page.getByTestId('safe-area')).toHaveCount(1);
  await settle(page);
  expect(await pixelsOf(page)).toEqual(before);
});

test('works the strip with the keyboard alone', async () => {
  launched = await launch();
  const { page } = launched;
  await rendered(page);
  const addSlide = page.getByRole('button', { name: 'Add slide', exact: true });
  await addSlide.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(slides(page)).toHaveCount(3);
  await expect(slides(page).nth(2)).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('Shift+Tab');
  await expect(slides(page).nth(2)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(slides(page).nth(1)).toBeFocused();
  await expect(slides(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(slides(page).first()).toBeFocused();
  await expect(slides(page).first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(slides(page).nth(2)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('listbox', { name: 'Slides' }).locator('[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('Tab');
  await expect(addSlide).toBeFocused();
});

test('renames the project in place as one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  const name = page.getByRole('textbox', { name: 'Project name' });
  await name.fill('Habit tracker');
  await name.press('Enter');
  await expect(name).toHaveValue('Habit tracker');
  await expect(page.getByRole('button', { name: 'Undo Rename project' })).toBeEnabled();
  await name.fill('Something else');
  await name.press('Escape');
  await expect(name).toHaveValue('Habit tracker');
  await page.getByRole('button', { name: 'Undo Rename project' }).click();
  await expect(name).toHaveValue('Untitled project');
});

test('switches slides fast and re-renders only the slide that changed', async () => {
  launched = await launch();
  const { page } = launched;
  await rendered(page);
  const addSlide = page.getByRole('button', { name: 'Add slide', exact: true });
  for (let i = 0; i < 9; i += 1) await addSlide.click();
  await expect(slides(page)).toHaveCount(10);
  await expect.poll(async () => (await rendersOf(page)).every((count) => count >= 1)).toBe(true);
  await settle(page);

  const switchTimes = await page.evaluate(async () => {
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    const times: number[] = [];
    for (const index of [0, 5, 9, 3, 7, 1, 8, 2, 6, 4]) {
      const option = options[index];
      if (!option) throw new Error('missing option');
      const start = performance.now();
      option.click();
      // Measured to the next painted frame, so the time includes layout and paint of the new marker.
      await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      if (option.getAttribute('aria-selected') !== 'true') throw new Error('slide did not become current');
      times.push(performance.now() - start);
    }
    return times;
  });
  console.log(`slide switch ms: ${switchTimes.map((time) => time.toFixed(1)).join(', ')}`);
  expect(Math.max(...switchTimes)).toBeLessThan(100);

  await slides(page).nth(4).click();
  await settle(page);
  const before = await rendersOf(page);
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await rendered(page, 4, (before[4] ?? 0) + 1);
  await settle(page);
  await page.waitForTimeout(200);
  const after = await rendersOf(page);
  const changed = after.map((count, index) => count - (before[index] ?? 0));
  console.log(`renders per slide after adding a layer: ${changed.join(', ')}`);
  expect(changed).toEqual(changed.map((_, index) => (index === 4 ? 1 : 0)));

  // A zoom step scales the pictures at once and redraws them only after the zoom has been still for a moment.
  const beforeZoom = await rendersOf(page);
  const step = await page.evaluate(async () => {
    const counts = () => [...document.querySelectorAll<HTMLCanvasElement>('canvas.slide-canvas')].map((canvas) => Number(canvas.dataset['renders'] ?? 0));
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => { setTimeout(resolve, 0); }));
    const current = document.querySelector<HTMLCanvasElement>('[role="option"][aria-selected="true"] canvas');
    const zoomIn = [...document.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === 'Zoom in');
    if (!current || !zoomIn) throw new Error('missing elements');
    const width = current.getBoundingClientRect().width;
    const renders = Number(current.dataset['renders']);
    const start = performance.now();
    zoomIn.click();
    await frame();
    const stepMs = performance.now() - start;
    const afterFrame = counts();
    const scaled = current.getBoundingClientRect().width > width;
    await new Promise((resolve) => setTimeout(resolve, 60));
    const after60 = counts();
    while (Number(current.dataset['renders']) === renders) await frame();
    return { stepMs, sharpMs: performance.now() - start, afterFrame, after60, scaled };
  });
  console.log(`zoom step ms to the scaled frame: ${step.stepMs.toFixed(1)}; ms until the current slide is sharp again: ${step.sharpMs.toFixed(1)}`);
  expect(step.scaled).toBe(true);
  expect(step.afterFrame).toEqual(beforeZoom);
  expect(step.after60).toEqual(beforeZoom);
  expect(step.sharpMs).toBeGreaterThanOrEqual(120);

  await page.waitForTimeout(300);
  const afterZoom = await rendersOf(page);
  const inView = await page.evaluate(() => {
    const viewport = document.querySelector('.canvas-viewport')?.getBoundingClientRect();
    if (!viewport) throw new Error('no viewport');
    const crossing = [...document.querySelectorAll('.slide-frame')].map((frame) => {
      const rect = frame.getBoundingClientRect();
      return rect.right > viewport.left && rect.left < viewport.right;
    });
    return crossing.map((_, index) => crossing.slice(Math.max(0, index - 1), index + 2).some(Boolean));
  });
  const redrawn = afterZoom.map((count, index) => count - (beforeZoom[index] ?? 0));
  console.log(`renders per slide after one zoom step: ${redrawn.join(', ')}`);
  expect(redrawn).toEqual(inView.map((shown) => (shown ? 1 : 0)));
  expect(redrawn).toContain(0);

  const sharp = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('[role="option"][aria-selected="true"] canvas');
    return canvas ? { backing: canvas.width, css: canvas.getBoundingClientRect().width * window.devicePixelRatio } : null;
  });
  expect(Math.abs((sharp?.backing ?? 0) - (sharp?.css ?? -10))).toBeLessThan(1);

  // A slide that was off screen at the last zoom is redrawn when it comes into view.
  expect(redrawn[0]).toBe(0);
  await slides(page).nth(4).focus();
  await page.keyboard.press('Home');
  await rendered(page, 0, (afterZoom[0] ?? 0) + 1);
});

test('draws only the slides in view when ten slides appear at once', async () => {
  launched = await launch();
  const { page } = launched;
  await rendered(page);
  const addSlide = page.getByRole('button', { name: 'Add slide', exact: true });
  for (let i = 0; i < 9; i += 1) await addSlide.click();
  const undo = page.getByRole('button', { name: /^Undo/ });
  for (let i = 0; i < 9; i += 1) await undo.click();
  await expect(slides(page)).toHaveCount(1);
  // Nine redo presses within one task bring back nine slides with new canvases in a single page update, the current one at the far end.
  await page.evaluate(() => {
    const mac = navigator.userAgent.includes('Macintosh');
    for (let i = 0; i < 9; i += 1) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z', shiftKey: true, metaKey: mac, ctrlKey: !mac }));
  });
  await expect(slides(page)).toHaveCount(10);
  await page.waitForTimeout(400);
  const renders = await rendersOf(page);
  const inView = await page.evaluate(() => {
    const viewport = document.querySelector('.canvas-viewport')?.getBoundingClientRect();
    if (!viewport) throw new Error('no viewport');
    const crossing = [...document.querySelectorAll('.slide-frame')].map((frame) => {
      const rect = frame.getBoundingClientRect();
      return rect.right > viewport.left && rect.left < viewport.right;
    });
    return crossing.map((_, index) => crossing.slice(Math.max(0, index - 1), index + 2).some(Boolean));
  });
  console.log(`renders per slide after ten slides appear: ${renders.join(', ')}`);
  expect(renders.slice(1).map((count) => count > 0)).toEqual(inView.slice(1));
  expect(renders).toContain(0);
  // A slide without a picture shows its background colour, white for a blank slide.
  const hidden = renders.indexOf(0);
  expect(await page.locator('.slide-frame').nth(hidden).evaluate((frame) => getComputedStyle(frame).backgroundColor)).toBe('rgb(255, 255, 255)');
});

for (const theme of ['light', 'dark'] as const) {
  test(`holds the layout at 1100 by 700 in ${theme}`, async () => {
    launched = await launch();
    const { app, page } = launched;
    await app.evaluate(({ BrowserWindow, nativeTheme }, source) => {
      nativeTheme.themeSource = source;
      BrowserWindow.getAllWindows()[0]?.setSize(1100, 700);
    }, theme);
    // Playwright emulates a light colour scheme unless told otherwise.
    await page.emulateMedia({ colorScheme: theme });
    await expect.poll(() => page.evaluate(() => window.outerWidth)).toBe(1100);
    await page.getByRole('tab', { name: 'Text' }).click();
    await page.getByRole('button', { name: 'Add text' }).click();
    await page.getByRole('button', { name: 'Add slide', exact: true }).click();
    await page.getByRole('tab', { name: 'Elements' }).click();
    await page.getByRole('button', { name: 'Ellipse' }).click();
    await page.getByRole('button', { name: 'Fit slide' }).click();
    await expect.poll(async () => (await rendersOf(page)).every((count) => count >= 2)).toBe(true);
    await settle(page);

    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const boxes = await page.evaluate(() => {
      const rect = (selector: string) => {
        const node = document.querySelector(selector);
        if (!node) throw new Error(`missing ${selector}`);
        const r = node.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      };
      return {
        title: rect('.project-title'),
        history: rect('.history-controls'),
        controls: rect('.canvas-controls'),
        canvas: rect('main.canvas'),
        current: rect('[role="option"][aria-selected="true"] .slide-frame'),
      };
    });
    expect(boxes.title.right).toBeLessThanOrEqual(boxes.history.left);
    expect(boxes.controls.right).toBeLessThanOrEqual(boxes.canvas.right);
    expect(boxes.controls.bottom).toBeLessThanOrEqual(boxes.canvas.bottom);
    // The fitted slide stays clear of the floating controls.
    const overlaps = boxes.current.right > boxes.controls.left && boxes.current.bottom > boxes.controls.top;
    expect(overlaps).toBe(false);

    await mkdir(shotsDir, { recursive: true });
    await page.screenshot({ path: join(shotsDir, `canvas-1100x700-${theme}.png`) });
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`fills a large window without overflow in ${theme}`, async () => {
    launched = await launch();
    const { app, page } = launched;
    // The whole work area of the screen, which is as large as this machine allows.
    const area = await app.evaluate(({ BrowserWindow, screen }) => {
      const { width, height } = screen.getPrimaryDisplay().workAreaSize;
      BrowserWindow.getAllWindows()[0]?.setSize(width, height);
      return { width, height };
    });
    await page.emulateMedia({ colorScheme: theme });
    await expect.poll(() => page.evaluate(() => window.outerWidth)).toBeGreaterThan(1300);
    await page.getByRole('tab', { name: 'Text' }).click();
    await page.getByRole('button', { name: 'Add text' }).click();
    await page.getByRole('tab', { name: 'Elements' }).click();
    await page.getByRole('button', { name: 'Rectangle' }).click();
    await page.getByRole('button', { name: 'Add slide', exact: true }).click();
    await page.getByRole('button', { name: 'Ellipse' }).click();
    await page.getByRole('button', { name: 'Add slide', exact: true }).click();
    await page.getByRole('button', { name: 'Fit slide' }).click();
    await expect.poll(async () => (await rendersOf(page)).every((count) => count >= 1)).toBe(true);
    await settle(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await mkdir(shotsDir, { recursive: true });
    await page.screenshot({ path: join(shotsDir, `canvas-large-${String(area.width)}x${String(area.height)}-${theme}.png`) });
  });
}

test('frees the pictures of slides far from view at 200 percent with ten slides', async () => {
  launched = await launch();
  const { app, page } = launched;
  await rendered(page);
  const addSlide = page.getByRole('button', { name: 'Add slide', exact: true });
  for (let i = 0; i < 9; i += 1) await addSlide.click();
  await expect(slides(page)).toHaveCount(10);
  for (let i = 0; i < 6; i += 1) await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.locator('[data-testid="strip"]')).toHaveAttribute('data-zoom', '2');
  // Visiting every slide draws each one at 200% once.
  await slides(page).nth(9).focus();
  for (let i = 9; i >= 0; i -= 1) {
    await page.keyboard.press(i === 9 ? 'End' : 'ArrowLeft');
    await rendered(page, i);
    await page.waitForTimeout(150);
  }
  await page.waitForTimeout(500);
  const widths = await page.locator('canvas.slide-canvas').evaluateAll((canvases) => canvases.map((canvas) => (canvas as HTMLCanvasElement).width));
  const megabytes = await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().reduce((sum, metric) => sum + metric.memory.workingSetSize, 0) / 1024);
  console.log(`backing widths with ten slides at 200%: ${widths.join(', ')}; memory over all app processes: ${megabytes.toFixed(0)} MB`);
  expect(widths.slice(3)).toEqual(widths.slice(3).map(() => 0));
  expect(megabytes).toBeLessThan(600);
});

test('fits again when the canvas changes size while fitted, and leaves a hand-set view alone', async () => {
  launched = await launch();
  const { app, page } = launched;
  await rendered(page);
  // Horizontal offset of the current slide's centre from the centre of the area right of the vertical ruler.
  const offCentre = () =>
    page.evaluate(() => {
      const viewport = document.querySelector('.canvas-viewport')?.getBoundingClientRect();
      const frame = document.querySelector('[role="option"][aria-selected="true"] .slide-frame')?.getBoundingClientRect();
      if (!viewport || !frame) throw new Error('missing elements');
      return Math.abs(frame.left + frame.width / 2 - (viewport.left + 20 + (viewport.width - 20) / 2));
    });
  expect(await offCentre()).toBeLessThan(2);
  await page.getByRole('button', { name: 'Hide inspector' }).click();
  await expect.poll(offCentre).toBeLessThan(2);
  await page.getByRole('button', { name: 'Show inspector' }).click();
  await expect.poll(offCentre).toBeLessThan(2);
  await app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    window?.setSize(1250, 760);
  });
  await expect.poll(() => page.evaluate(() => window.outerWidth)).toBe(1250);
  await expect.poll(offCentre).toBeLessThan(2);

  await page.getByRole('button', { name: 'Zoom in' }).click();
  const strip = page.getByTestId('strip');
  const handSet = await strip.getAttribute('style');
  await page.getByRole('button', { name: 'Hide inspector' }).click();
  await settle(page);
  await page.waitForTimeout(100);
  expect(await strip.getAttribute('style')).toBe(handSet);
});
