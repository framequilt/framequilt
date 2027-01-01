import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Command } from '../../src/renderer/state/commands';
import type { Layer, Project } from '../../src/shared/model/types';
import { pauseClock } from './clock';
import { addPictures } from './images';
import { close, editorStore, launch, type Launched, root } from './launch';
import { perfLimit } from './limits';
import { canvasCorner, strayMove } from './pointer';
import { zoomSettled } from './settle';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

// The blank project's phone slide, in design units.
const design = { width: 1320, height: 2868 };
// A new rectangle or ellipse is a centred square of 0.4 times the shorter side.
const square = { x: 396, y: 1170, w: 528, h: 528 };

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const frame = (page: Page) => page.getByTestId('selection-frame');
// A drag sends one pointer move per display frame, so the share of moves that draw does not depend on the refresh rate.
const nextFrame = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      }),
  );
const status = (page: Page) => page.getByTestId('selection-status');
const currentSlide = (page: Page) => page.locator('[role="option"][aria-selected="true"]');

const slideRect = async (page: Page) => {
  const box = await currentSlide(page).locator('.slide-frame').boundingBox();
  if (!box) throw new Error('no slide frame');
  return box;
};

/** CSS px per design unit at the current zoom. */
const unit = async (page: Page) => {
  // The picture is a whole number of device pixels wide, so at a pixel ratio of 1 it can be half a pixel off; the caption has the exact width.
  const caption = await currentSlide(page).getByTestId('slide-caption').boundingBox();
  if (!caption) throw new Error('no slide caption');
  return caption.width / design.width;
};

/** Viewport CSS px of a design point on the current slide. */
const at = async (page: Page, x: number, y: number) => {
  const box = await slideRect(page);
  const scale = await unit(page);
  return { x: box.x + x * scale, y: box.y + y * scale };
};

const boxOf = async (page: Page) => {
  const node = frame(page);
  const read = async (name: string) => Number(await node.getAttribute(`data-${name}`));
  return { x: await read('x'), y: await read('y'), w: await read('w'), h: await read('h'), rotation: await read('rotation') };
};

type PointerLog = Window & { pointerLog?: string[] };

/** Records every pointer event from now on with the strip transform and the canvas box at that moment; `take` returns the record so far and clears it. */
const recordPointer = async (page: Page) => {
  await page.evaluate(() => {
    const log: string[] = [];
    const note = (event: PointerEvent): void => {
      const strip = document.querySelector<HTMLElement>('[data-testid="strip"]')?.style.transform ?? 'none';
      const box = document.querySelector('.canvas-viewport')?.getBoundingClientRect();
      const canvas = box ? [box.left, box.top, box.width, box.height].join(',') : 'none';
      log.push(`${event.type} ${String(event.clientX)},${String(event.clientY)} buttons ${String(event.buttons)} strip ${strip} canvas ${canvas}`);
    };
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) window.addEventListener(type, note as EventListener, true);
    (window as PointerLog).pointerLog = log;
  });
  return { take: () => page.evaluate(() => (window as PointerLog).pointerLog?.splice(0).join('\n') ?? '') };
};

const addShape = async (page: Page, name: 'Rectangle' | 'Ellipse') => {
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name }).click();
};

const drag = async (page: Page, from: { x: number; y: number }, by: { x: number; y: number }, steps = 8) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps });
  await page.mouse.up();
};

test('selects a layer by click and clears the selection on empty slide area', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Rectangle');
  const empty = await at(page, 100, 100);
  await page.mouse.click(empty.x, empty.y);
  await expect(frame(page)).toHaveCount(0);
  await expect(status(page)).toHaveText('Selection cleared');
  const middle = await at(page, 660, 1434);
  await page.mouse.click(middle.x, middle.y);
  await expect(frame(page)).toBeVisible();
  await expect(status(page)).toHaveText('Rectangle, shape, selected');
  expect(await boxOf(page)).toEqual({ ...square, rotation: 0 });
});

/** Five slides with a rectangle on the last, slide 4 current, and the view panned so the last slide's right edge is `inset` px inside the canvas. */
const lastSlideAt = async (page: Page, inset: number) => {
  const addSlide = page.getByRole('button', { name: 'Add slide', exact: true });
  for (let i = 0; i < 4; i += 1) await addSlide.click();
  await addShape(page, 'Rectangle');
  await currentSlide(page).focus();
  // With a layer selected the arrows nudge it, so Escape clears the selection first.
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('option').nth(3)).toHaveAttribute('aria-selected', 'true');
  const edges = () =>
    page.evaluate(() => {
      const viewport = document.querySelector('.canvas-viewport')?.getBoundingClientRect();
      const last = [...document.querySelectorAll('.slide-frame')].at(-1)?.getBoundingClientRect();
      if (!viewport || !last) throw new Error('missing elements');
      return { viewport: { x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2, right: viewport.right }, last: last.right };
    });
  const before = await edges();
  await page.mouse.move(before.viewport.x, before.viewport.y);
  await page.mouse.wheel(before.last - (before.viewport.right - inset), 0);
  await expect.poll(async () => Math.abs((await edges()).last - (before.viewport.right - inset))).toBeLessThan(0.5);
};

/** Drags the rectangle on the last slide by 150 design units and returns the view during the drag and after it. */
const dragOnLastSlide = async (page: Page) => {
  const last = page.getByRole('option').last();
  const box = await last.locator('.slide-frame').boundingBox();
  const caption = await last.getByTestId('slide-caption').boundingBox();
  if (!box || !caption) throw new Error('no last slide');
  const scale = caption.width / design.width;
  const strip = page.getByTestId('strip');
  const before = await strip.getAttribute('style');
  const from = { x: box.x + 660 * scale, y: box.y + 1434 * scale };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 150 * scale, from.y, { steps: 6 });
  const during = await strip.getAttribute('style');
  await page.mouse.up();
  return { before, during, after: await strip.getAttribute('style') };
};

const lastSlideShown = (page: Page) =>
  page.evaluate(() => {
    const viewport = document.querySelector('.canvas-viewport')?.getBoundingClientRect();
    const last = [...document.querySelectorAll('.slide-frame')].at(-1)?.getBoundingClientRect();
    return !!viewport && !!last && last.left >= viewport.left && last.right <= viewport.right;
  });

test('leaves the view alone when a drag starts on a fully visible last slide while Add slide is out of view', async () => {
  launched = await launch();
  const { page } = launched;
  await lastSlideAt(page, 10);
  const views = await dragOnLastSlide(page);
  await expect(page.getByRole('option').last()).toHaveAttribute('aria-selected', 'true');
  expect(views.during).toBe(views.before);
  expect(views.after).toBe(views.before);
  expect((await boxOf(page)).x).toBeCloseTo(square.x + 150, 0);
});

test('moves a layer by the pointer movement when the drag starts on a partly visible slide, and shows the slide on release', async () => {
  launched = await launch();
  const { page } = launched;
  await lastSlideAt(page, -60);
  const views = await dragOnLastSlide(page);
  expect(views.during).toBe(views.before);
  expect((await boxOf(page)).x).toBeCloseTo(square.x + 150, 0);
  await expect.poll(() => lastSlideShown(page)).toBe(true);
});

// The move without a button releases pointer capture, and Chromium then sends no move from outside the window, only the release.
test('leaves a layer where the pointer is released outside the window after a move without a pressed button, and then shows the slide', async () => {
  launched = await launch();
  const { page } = launched;
  await lastSlideAt(page, -60);
  const caption = await page.getByRole('option').last().getByTestId('slide-caption').boundingBox();
  const box = await page.getByRole('option').last().locator('.slide-frame').boundingBox();
  if (!caption || !box) throw new Error('no last slide');
  const scale = caption.width / design.width;
  const from = { x: box.x + 660 * scale, y: box.y + 1434 * scale };
  // A slide's width past the window, so that at any window size the layer lands clear of the slide's edges, where it would snap.
  const outside = (await page.evaluate(() => window.innerWidth)) + caption.width;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 10, from.y, { steps: 2 });
  await strayMove(page, await canvasCorner(page));
  await page.mouse.move(outside, from.y);
  await page.mouse.up();
  expect((await boxOf(page)).x).toBeCloseTo(square.x + (outside - from.x) / scale, 0);
  await expect.poll(() => lastSlideShown(page)).toBe(true);
});

test('still selects the layer under the pointer after the keyboard reaches Add slide outside the canvas', async () => {
  launched = await launch();
  const { app, page } = launched;
  // On a wide canvas Add slide stays inside it even at the largest zoom, so the test runs at the smallest window.
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1100, 700);
  });
  await expect.poll(() => page.evaluate(() => [window.outerWidth, window.outerHeight])).toEqual([1100, 700]);
  await addShape(page, 'Rectangle');
  const outside = () =>
    page.evaluate(() => {
      const button = document.querySelector('.add-slide')?.getBoundingClientRect();
      const viewport = document.querySelector('.canvas-viewport')?.getBoundingClientRect();
      if (!button || !viewport) throw new Error('missing elements');
      return button.left >= viewport.right;
    });
  for (let i = 0; i < 10 && !(await outside()); i += 1) await page.getByRole('button', { name: 'Zoom in' }).click();
  expect(await outside()).toBe(true);
  await zoomSettled(page);
  await currentSlide(page).focus();
  const before = await slideRect(page);
  // Tab leaves the only layer, which clears the selection, and moves on to the next control.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Add slide', exact: true })).toBeFocused();
  await expect(status(page)).toHaveText('Selection cleared');
  expect(await slideRect(page)).toEqual(before);
  const middle = await at(page, 660, 1434);
  await page.mouse.click(middle.x, middle.y);
  await expect(status(page)).toHaveText('Rectangle, shape, selected');
});

for (const zoomSteps of [0, 2]) {
  test(`moves a layer by the dragged design units in one undo step (zoom steps: ${String(zoomSteps)})`, async () => {
    launched = await launch();
    const { page } = launched;
    await addShape(page, 'Rectangle');
    for (let i = 0; i < zoomSteps; i += 1) await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.waitForTimeout(200);
    const scale = await unit(page);
    const from = await at(page, 600, 1300);
    // In design units, so that on any window size the layer stays clear of the slide edges and centre, where it would snap.
    await drag(page, from, { x: 150 * scale, y: 100 * scale });
    const moved = await boxOf(page);
    expect(moved.x).toBeCloseTo(square.x + 150, 0);
    expect(moved.y).toBeCloseTo(square.y + 100, 0);
    await expect(page.getByRole('button', { name: 'Undo Move' })).toBeEnabled();
    await page.getByRole('button', { name: 'Undo Move' }).click();
    expect(await boxOf(page)).toMatchObject({ x: square.x, y: square.y });
    await expect(page.getByRole('button', { name: 'Undo Add layer' })).toBeEnabled();
  });
}

const centreOf = async (page: Page, testId: string) => {
  const box = await page.getByTestId(testId).boundingBox();
  if (!box) throw new Error(`no ${testId}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

// A rectangle and an ellipse side by side: the ellipse is dragged 600 design units to the right, clear of every snap target.
const twoShapes = async (page: Page) => {
  await addShape(page, 'Rectangle');
  await addShape(page, 'Ellipse');
  const scale = await unit(page);
  await drag(page, await at(page, 660, 1434), { x: 600 * scale, y: 0 });
  const empty = await at(page, 100, 300);
  await page.mouse.click(empty.x, empty.y);
  await expect(status(page)).toHaveText('Selection cleared');
};

const clickAt = async (page: Page, x: number, y: number, shift = false) => {
  const point = await at(page, x, y);
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.click(point.x, point.y);
  if (shift) await page.keyboard.up('Shift');
};

test('resizes from a corner handle with the opposite corner fixed', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Rectangle');
  const scale = await unit(page);
  // In design units, so that on any window size the corner stays clear of the slide edges and centre, where it would snap.
  await drag(page, await centreOf(page, 'handle-1-1'), { x: 120 * scale, y: 120 * scale });
  const resized = await boxOf(page);
  expect(resized.x).toBe(square.x);
  expect(resized.y).toBe(square.y);
  expect(resized.w).toBeCloseTo(square.w + 120, 0);
  expect(resized.h).toBeCloseTo(square.h + 120, 0);
  await expect(page.getByRole('button', { name: 'Undo Resize' })).toBeEnabled();
});

test('rotates with the rotate handle, snapping to 15 degree steps with Shift', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Rectangle');
  const knob = await centreOf(page, 'rotate-handle');
  const centre = await at(page, 660, 1434);
  await page.keyboard.down('Shift');
  await page.mouse.move(knob.x, knob.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + 60, centre.y + 4, { steps: 10 });
  await expect(page.locator('.angle-readout')).toHaveText('90°');
  await page.mouse.up();
  await page.keyboard.up('Shift');
  expect(await boxOf(page)).toEqual({ ...square, rotation: 90 });
  await expect(page.locator('.angle-readout')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo Rotate' })).toBeEnabled();
});

test('moves a duplicate with Alt and leaves the original', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Rectangle');
  const scale = await unit(page);
  await page.keyboard.down('Alt');
  await drag(page, await at(page, 660, 1434), { x: 100 * scale, y: 0 });
  await page.keyboard.up('Alt');
  expect((await boxOf(page)).x).toBeCloseTo(square.x + 100, 0);
  await expect(page.getByRole('button', { name: 'Undo Duplicate' })).toBeEnabled();
  await page.keyboard.press(`${mod}+a`);
  await expect(status(page)).toHaveText('2 layers selected');
});

test('snaps to the slide edge with a visible line, and not when snapping is off or Ctrl or Cmd is held', async () => {
  launched = await launch();
  const { app, page } = launched;
  await addShape(page, 'Rectangle');
  const scale = await unit(page);
  const from = await at(page, 660, 1434);
  // 392 units left puts the left edge 4 units from the slide edge, inside the 6 unit threshold.
  const by = { x: -392 * scale, y: 0 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y, { steps: 10 });
  // A snap line along one axis has no width or no height, so its presence is what can be checked.
  await expect(page.getByTestId('snap-line')).not.toHaveCount(0);
  await page.mouse.up();
  await expect(page.getByTestId('snap-line')).toHaveCount(0);
  expect((await boxOf(page)).x).toBe(0);

  // Each drag below reports its pointer path, with the view and canvas box at every event, if it lands elsewhere.
  const pointer = await recordPointer(page);
  await page.getByRole('button', { name: /^Undo/ }).click();
  await page.keyboard.down(mod);
  const startWithKey = (await boxOf(page)).x;
  await pointer.take();
  await drag(page, from, by, 10);
  await page.keyboard.up(mod);
  expect((await boxOf(page)).x, `from x ${String(startWithKey)}, press ${JSON.stringify(from)}, by ${JSON.stringify(by)}\n${await pointer.take()}`).toBeCloseTo(4, 0);

  await page.getByRole('button', { name: /^Undo/ }).click();
  await app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()?.getMenuItemById('view.toggleSnap')?.click();
  });
  await expect(page.getByRole('button', { name: 'Snap to guides and layers' })).toHaveAttribute('aria-pressed', 'false');
  const startSnapOff = (await boxOf(page)).x;
  await pointer.take();
  await drag(page, from, by, 10);
  expect((await boxOf(page)).x, `from x ${String(startSnapOff)}, press ${JSON.stringify(from)}, by ${JSON.stringify(by)}\n${await pointer.take()}`).toBeCloseTo(4, 0);
  await page.getByRole('button', { name: 'Snap to guides and layers' }).click();
  await expect(page.getByRole('button', { name: 'Snap to guides and layers' })).toHaveAttribute('aria-pressed', 'true');
});

// Whole-pixel pointer paths at 1100 by 720 that leave a rounding residue of about 1e-13 when the snapped position is computed as a sum of deltas.
test('stores a snapped position exactly after a drag in whole pixels, on either axis and on a target other than 0', async () => {
  launched = await launch();
  const { app, page } = launched;
  // A height every supported screen has room for; a smaller work area gets the tallest size that fits.
  const size = await app.evaluate(({ BrowserWindow, screen }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) throw new Error('no window');
    const [, minHeight = 0] = window.getMinimumSize();
    const next = [1100, Math.max(minHeight, Math.min(720, screen.getPrimaryDisplay().workArea.height))] as const;
    window.setSize(...next);
    return next;
  });
  await expect.poll(() => page.evaluate(() => [window.outerWidth, window.outerHeight])).toEqual(size);
  await addShape(page, 'Rectangle');
  await expect(frame(page)).toBeVisible();
  await expect
    .poll(async () => {
      const before = await slideRect(page);
      await nextFrame(page);
      return JSON.stringify(before) === JSON.stringify(await slideRect(page));
    })
    .toBe(true);
  const drags = [
    { axis: 'x', target: 0, by: { x: -390, y: 0 } },
    // The right side on the right slide edge.
    { axis: 'x', target: design.width - square.w, by: { x: 390, y: 0 } },
    { axis: 'y', target: 0, by: { x: 0, y: -1164 } },
  ] as const;
  for (const { axis, target, by } of drags) {
    for (const steps of [2, 4]) {
      const from = await at(page, 660, 1434);
      const to = await at(page, 660 + by.x, 1434 + by.y);
      const start = { x: Math.round(from.x), y: Math.round(from.y) };
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      for (let i = 1; i <= steps; i += 1) {
        await page.mouse.move(start.x + Math.round(((to.x - from.x) * i) / steps), start.y + Math.round(((to.y - from.y) * i) / steps));
        await nextFrame(page);
      }
      await page.mouse.up();
      expect((await boxOf(page))[axis], `${axis} after ${String(steps)} steps by ${JSON.stringify(by)}`).toBe(target);
      await page.getByRole('button', { name: 'Undo Move' }).click();
      await expect(frame(page)).toHaveAttribute(`data-${axis}`, String(square[axis]));
    }
  }
});

// A pointer the test does not drive, such as a virtual display's own, can report a move with no button pressed in the middle of a drag.
test('keeps a dragged layer where the pressed pointer leaves it when a move without a pressed button arrives', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Rectangle');
  const scale = await unit(page);
  const from = await at(page, 660, 1434);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // 150 units keep every edge of the layer more than 100 units from a snap target, whatever the zoom.
  await page.mouse.move(from.x - 150 * scale, from.y, { steps: 4 });
  await strayMove(page, await at(page, 300, 300));
  await page.mouse.up();
  const box = await boxOf(page);
  expect(box.x).toBeCloseTo(square.x - 150, 0);
  expect(box.y).toBeCloseTo(square.y, 0);
});

// The move without a button releases pointer capture, so the rest of the drag over the inspector reaches the canvas only if the drag follows the pointer.
test('keeps following a layer drag that leaves the canvas after a move without a pressed button, and ends it at the release', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Rectangle');
  const scale = await unit(page);
  const from = await at(page, 660, 1434);
  const canvas = await page.locator('main.canvas').boundingBox();
  if (!canvas) throw new Error('no canvas');
  // Left of the canvas, over the side panel, which is beside the canvas in the window at every size; the inspector is not.
  const to = { x: canvas.x - 60, y: from.y };
  expect(to.x, 'drag target inside the window').toBeGreaterThan(0);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y, { steps: 2 });
  await strayMove(page, await canvasCorner(page));
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  // Escape cancels a running drag, so after the release it must leave the layer where the drag put it.
  await page.keyboard.press('Escape');
  const x = await (await editorStore(page)).evaluate((store) => store.getState().project.slides[0]?.layers[0]?.x);
  expect(x).toBeCloseTo(square.x + (to.x - from.x) / scale, 0);
});

test('cancels a drag with Escape and leaves no undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Rectangle');
  const from = await at(page, 660, 1434);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 80, from.y + 50, { steps: 5 });
  expect((await boxOf(page)).x).not.toBe(square.x);
  await page.keyboard.press('Escape');
  await page.mouse.move(from.x + 120, from.y + 50, { steps: 3 });
  await page.mouse.up();
  expect(await boxOf(page)).toEqual({ ...square, rotation: 0 });
  await expect(page.getByRole('button', { name: 'Undo Add layer' })).toBeEnabled();
  await expect(page.getByRole('button', { name: /^Redo/ })).toBeDisabled();
});

test('adds and removes layers with Shift-click and selects with a marquee', async () => {
  launched = await launch();
  const { page } = launched;
  await twoShapes(page);
  // The rectangle's centre column, far from the frame's edge handles, whose hit area is a fixed screen size at every zoom.
  await clickAt(page, 660, 1300);
  await clickAt(page, 1250, 1434, true);
  await expect(status(page)).toHaveText('2 layers selected');
  await clickAt(page, 660, 1300, true);
  await expect(status(page)).toHaveText('Ellipse, shape, selected');

  await clickAt(page, 100, 300);
  const from = await at(page, 50, 300);
  const to = await at(page, 1300, 1300);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await expect(page.getByTestId('marquee')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('marquee')).toHaveCount(0);
  await expect(status(page)).toHaveText('2 layers selected');
});

test('aligns two layers in one undo step and a single layer to the slide', async () => {
  launched = await launch();
  const { page } = launched;
  await twoShapes(page);
  await page.keyboard.press(`${mod}+a`);
  await expect(status(page)).toHaveText('2 layers selected');
  const toolbar = page.getByRole('toolbar', { name: 'Align and distribute' });
  await expect(toolbar.getByRole('button', { name: 'Distribute horizontally' })).toBeDisabled();
  await toolbar.getByRole('button', { name: 'Align left edges' }).click();
  await expect(page.getByRole('button', { name: 'Undo Align left' })).toBeEnabled();
  await clickAt(page, 660, 1434);
  await expect(status(page)).toHaveText('Ellipse, shape, selected');
  expect((await boxOf(page)).x).toBe(square.x);
  await toolbar.getByRole('button', { name: 'Align to slide right' }).click();
  expect((await boxOf(page)).x).toBe(design.width - square.w);
});

test('nudges by 1 and 10 design units and folds a quick run into one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Rectangle');
  await clickAt(page, 660, 1434);
  await pauseClock(page);
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'Shift+ArrowDown']) await page.keyboard.press(key);
  expect(await boxOf(page)).toMatchObject({ x: square.x + 3, y: square.y + 10 });
  await page.getByRole('button', { name: 'Undo Move' }).click();
  expect(await boxOf(page)).toMatchObject({ x: square.x, y: square.y });
  await expect(page.getByRole('button', { name: 'Undo Add layer' })).toBeEnabled();
});

test('opens the context menu by keyboard, moves through it, and returns focus to the canvas', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Rectangle');
  await clickAt(page, 660, 1434);
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'Layer actions' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Duplicate' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(currentSlide(page)).toBeFocused();
  await expect(frame(page)).toBeVisible();

  await page.keyboard.press('ContextMenu');
  await expect(menu).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(frame(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo Delete' })).toBeEnabled();

  const empty = await at(page, 100, 300);
  await page.mouse.click(empty.x, empty.y, { button: 'right' });
  const slideMenu = page.getByRole('menu', { name: 'Slide actions' });
  await expect(slideMenu.getByRole('menuitem', { name: 'Paste' })).toHaveAttribute('aria-disabled', 'true');
  await expect(slideMenu.getByRole('menuitem', { name: 'Select all' })).toBeFocused();
  await page.keyboard.press('Escape');
});

test('walks the layers with Tab, then leaves the canvas', async () => {
  launched = await launch();
  const { page } = launched;
  await twoShapes(page);
  await expect(currentSlide(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(status(page)).toHaveText('Rectangle, shape, selected');
  await page.keyboard.press('Tab');
  await expect(status(page)).toHaveText('Ellipse, shape, selected');
  await page.keyboard.press('Shift+Tab');
  await expect(status(page)).toHaveText('Rectangle, shape, selected');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(status(page)).toHaveText('Selection cleared');
  await expect(page.getByRole('button', { name: 'Add slide', exact: true })).toBeFocused();
});

test('deletes with Delete, reorders with brackets, clears with Escape, and ignores bare keys in a text field', async () => {
  launched = await launch();
  const { page } = launched;
  await twoShapes(page);
  await clickAt(page, 500, 1434);
  await page.keyboard.press(']');
  await expect(page.getByRole('button', { name: 'Undo Reorder' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(status(page)).toHaveText('Selection cleared');
  await clickAt(page, 500, 1434);
  const name = page.getByRole('textbox', { name: 'Project name' });
  await name.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Escape');
  await expect(frame(page)).toBeVisible();
  await clickAt(page, 500, 1434);
  await page.keyboard.press('Delete');
  await expect(frame(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo Delete' })).toBeEnabled();
  await clickAt(page, 1250, 1434);
  await page.keyboard.press('Backspace');
  await expect(frame(page)).toHaveCount(0);
});

test('selects all layers from the Edit menu, or all text when a text field has focus', async () => {
  launched = await launch();
  const { app, page } = launched;
  await twoShapes(page);
  const selectAll = () =>
    app.evaluate(({ Menu }) => {
      Menu.getApplicationMenu()?.getMenuItemById('edit.selectAll')?.click();
    });
  await selectAll();
  await expect(status(page)).toHaveText('2 layers selected');
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
  await clickAt(page, 100, 300);
  await expect(status(page)).toHaveText('Selection cleared');
  const name = page.getByRole('textbox', { name: 'Project name' });
  await name.focus();
  await page.keyboard.press('End');
  await selectAll();
  await expect.poll(() => name.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd, input.value.length])).toEqual([0, 16, 16]);
  // The field's text is selected, the page's own text is not.
  expect(await page.evaluate(() => window.getSelection()?.containsNode(document.querySelector('h1') ?? document.body, true))).toBe(false);
  await expect(status(page)).toHaveText('Selection cleared');
});

test('enters a group with a double-click and selects the child', async () => {
  launched = await launch();
  const { page } = launched;
  await twoShapes(page);
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Group', exact: true }).click();
  await expect(status(page)).toHaveText('Group, group, selected');
  await clickAt(page, 100, 300);
  await clickAt(page, 500, 1434);
  await expect(status(page)).toHaveText('Group, group, selected');
  const point = await at(page, 500, 1434);
  await page.mouse.dblclick(point.x, point.y);
  await expect(status(page)).toHaveText('Rectangle, shape, selected');
  await clickAt(page, 1250, 1434);
  await expect(status(page)).toHaveText('Ellipse, shape, selected');
});

test('keeps the selection across sections, the inspector and zoom, and clears it on a slide switch', async () => {
  launched = await launch();
  const { page } = launched;
  await addShape(page, 'Rectangle');
  await page.getByRole('tab', { name: 'Text' }).click();
  await page.getByRole('button', { name: 'Hide inspector' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(frame(page)).toBeVisible();
  expect(await boxOf(page)).toEqual({ ...square, rotation: 0 });
  await page.getByRole('button', { name: 'Add slide', exact: true }).click();
  await expect(frame(page)).toHaveCount(0);
  await page.keyboard.press(`${mod}+a`);
  await expect(frame(page)).toHaveCount(0);
  await currentSlide(page).focus();
  await page.keyboard.press('Home');
  await expect(page.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press(`${mod}+a`);
  await expect(frame(page)).toBeVisible();
  await page.keyboard.press('End');
  await expect(page.getByRole('option').last()).toHaveAttribute('aria-selected', 'true');
  await expect(frame(page)).toHaveCount(0);
});

test('holds 60 frames per second while dragging a layer with ten slides', async () => {
  launched = await launch();
  const { page } = launched;
  const addSlide = page.getByRole('button', { name: 'Add slide', exact: true });
  for (let i = 0; i < 9; i += 1) await addSlide.click();
  await expect(page.getByRole('option')).toHaveCount(10);
  await addShape(page, 'Rectangle');
  await page.waitForTimeout(300);
  const canvas = currentSlide(page).locator('canvas');
  const rendersBefore = Number(await canvas.getAttribute('data-renders'));
  await page.evaluate(() => {
    const record = window as unknown as { frameTimes: number[]; recording: boolean };
    record.frameTimes = [];
    record.recording = true;
    const loop = (time: number): void => {
      record.frameTimes.push(time);
      if (record.recording) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  const from = await at(page, 660, 1434);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const started = Date.now();
  let moves = 0;
  while (Date.now() - started < 2000) {
    moves += 1;
    await page.mouse.move(from.x + Math.sin(moves / 10) * 80, from.y + Math.cos(moves / 13) * 60);
    await nextFrame(page);
  }
  await page.mouse.up();
  const times = await page.evaluate(() => {
    const record = window as unknown as { frameTimes: number[]; recording: boolean };
    record.recording = false;
    return record.frameTimes.slice(1).map((time, index) => time - (record.frameTimes[index] ?? time));
  });
  const sorted = [...times].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const worst = sorted.at(-1) ?? 0;
  const renders = Number(await canvas.getAttribute('data-renders')) - rendersBefore;
  console.log(`drag frame ms over ${String(times.length)} frames: median ${median.toFixed(1)}, worst ${worst.toFixed(1)}; pointer moves ${String(moves)}, slide renders ${String(renders)}`);
  expect(median).toBeLessThan(perfLimit(17.5, 'time'));
  expect(worst).toBeLessThan(perfLimit(50, 'time'));
  // Each move draws the slide again, unless two moves fall in one frame.
  expect(renders).toBeGreaterThan(moves * perfLimit(0.8, 'ratio'));
});

for (const theme of ['light', 'dark'] as const) {
  test(`draws the selection instruments in ${theme}`, async () => {
    launched = await launch();
    const { app, page } = launched;
    await app.evaluate(({ nativeTheme }, source) => {
      nativeTheme.themeSource = source;
    }, theme);
    await page.emulateMedia({ colorScheme: theme });
    const shots = join(root, 'test-results/selection-shots');
    await mkdir(shots, { recursive: true });
    await twoShapes(page);

    await clickAt(page, 500, 1434);
    const knob = await centreOf(page, 'rotate-handle');
    await page.keyboard.down('Shift');
    await drag(page, knob, { x: 60, y: 10 }, 6);
    await page.keyboard.up('Shift');
    await expect(page.getByTestId('handle-1-1')).toBeVisible();
    await page.screenshot({ path: join(shots, `frame-${theme}.png`) });
    await page.getByRole('button', { name: 'Undo Rotate' }).click();

    await clickAt(page, 1250, 1434);
    const from = await at(page, 1250, 1434);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 20, from.y + 12, { steps: 4 });
    await page.mouse.move(from.x, from.y + 1, { steps: 4 });
    await expect(page.getByTestId('snap-line')).not.toHaveCount(0);
    await page.screenshot({ path: join(shots, `snap-${theme}.png`) });
    await page.mouse.up();

    await page.keyboard.press(`${mod}+a`);
    await expect(page.getByRole('toolbar', { name: 'Align and distribute' })).toBeVisible();
    await page.screenshot({ path: join(shots, `toolbar-${theme}.png`) });

    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu', { name: 'Layer actions' })).toBeVisible();
    await page.screenshot({ path: join(shots, `menu-${theme}.png`) });
  });
}

const fixtureLayer = async (fixture: string, slide: string, layer: string): Promise<Layer> => {
  const project = JSON.parse(await readFile(join(root, 'tests/fixtures/render', `${fixture}.json`), 'utf8')) as Project;
  const found = project.slides.find((candidate) => candidate.name === slide)?.layers.find((candidate) => candidate.name === layer);
  if (!found) throw new Error(`no ${layer} in ${fixture}.json`);
  return found;
};

test('holds 60 frames per second while dragging a layer on ten slides with images', async () => {
  launched = await launch();
  const { page } = launched;
  const device = await fixtureLayer('golden', 'Tilted', 'Phone');
  const headline = await fixtureLayer('text', 'Headline', 'Headline');
  const base = { rotation: 0, opacity: 1, locked: false, hidden: false, type: 'shape' } as const;
  const layers: Layer[] = [
    device,
    { ...headline, shadow: { colour: '#0000006B', blur: 30, offsetX: 0, offsetY: 16 } },
    { ...base, id: headline.id, name: 'Card', kind: 'rect', x: 140, y: 2300, w: 1040, h: 360, fill: '#FFFFFFCC', cornerRadius: 48 },
    { ...base, id: headline.id, name: 'Dot', kind: 'ellipse', x: 980, y: 160, w: 220, h: 220, fill: '#E8590C' },
  ];
  await expect(page.getByRole('option')).toHaveCount(1);
  // A 4K photo for each slide's background and one phone screenshot for the devices.
  const { assets } = await addPictures(page, [
    ...Array.from({ length: 10 }, (_, index) => ({ width: 3840, height: 2160, colour: `hsl(${String(index * 36)}, 60%, 55%)`, detail: 400 })),
    { width: 1290, height: 2796, colour: '#F4F6FA', detail: 40 },
  ]);
  const hashes = assets.map((asset) => asset.sha256);
  const store = await editorStore(page);
  await store.evaluate((editor, { added, photos, screen }) => {
    for (let i = 0; i < 9; i += 1) editor.dispatch({ type: 'addSlide', name: `Slide ${String(i + 2)}` });
    editor.getState().project.slides.forEach((slide, index) => {
      editor.dispatch({ type: 'setCurrentSlide', slideId: slide.id });
      const background = { type: 'image', asset: photos[index] ?? '', blur: 10, darken: 0.25, position: { x: 0.4, y: 0.5 }, scale: 1.2, grain: 0.12 } as const;
      editor.dispatch({ type: 'setSlideBackground', slideId: slide.id, background });
      for (const layer of added) editor.dispatch({ type: 'addLayer', layer: layer.type === 'device' ? { ...layer, screenshotAsset: screen } : layer } as Command);
    });
    const middle = editor.getState().project.slides[4];
    if (middle) editor.dispatch({ type: 'setCurrentSlide', slideId: middle.id });
  }, { added: layers, photos: hashes.slice(0, 10), screen: hashes[10] ?? '' });
  await expect(page.getByRole('option')).toHaveCount(10);
  await expect.poll(async () => currentSlide(page).locator('canvas').getAttribute('data-renders')).not.toBeNull();
  await page.waitForTimeout(500);
  const canvas = currentSlide(page).locator('canvas');
  const picture = await canvas.evaluate((node: HTMLCanvasElement) => `${String(node.width)} x ${String(node.height)}`);
  const rendersBefore = Number(await canvas.getAttribute('data-renders'));

  // Frame intervals, for each preview frame the time from the frame callback to the copy onto the visible canvas, and the pictures decoded.
  await page.evaluate(() => {
    const record = window as unknown as { frameTimes: number[]; drawTimes: number[]; decodes: number; recording: boolean };
    record.frameTimes = [];
    record.drawTimes = [];
    record.decodes = 0;
    record.recording = true;
    let frameStart = 0;
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) =>
      request((time) => {
        frameStart = performance.now();
        callback(time);
      });
    // The preview draws off screen, then copies the picture onto the visible canvas with drawImage.
    const copy = Reflect.get(CanvasRenderingContext2D.prototype, 'drawImage');
    CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: Parameters<typeof copy>) {
      copy.apply(this, args);
      if (record.recording) record.drawTimes.push(performance.now() - frameStart);
    } as typeof copy;
    const decode = window.createImageBitmap.bind(window) as (...args: unknown[]) => Promise<ImageBitmap>;
    const counted = (...args: unknown[]) => {
      if (record.recording) record.decodes += 1;
      return decode(...args);
    };
    Object.assign(window, { createImageBitmap: counted });
    const loop = (time: number): void => {
      record.frameTimes.push(time);
      if (record.recording) request(loop);
    };
    request(loop);
  });
  // The text layer sits near the top of the slide, clear of the device.
  const from = await at(page, 300, 400);
  await page.mouse.click(from.x, from.y);
  await expect(status(page)).toHaveText('Headline, text, selected');
  await page.mouse.down();
  const started = Date.now();
  let moves = 0;
  while (Date.now() - started < 2000) {
    moves += 1;
    await page.mouse.move(from.x + Math.sin(moves / 10) * 80, from.y + Math.cos(moves / 13) * 60);
    await nextFrame(page);
  }
  await page.mouse.up();
  const { frames, draws, decodes } = await page.evaluate(() => {
    const record = window as unknown as { frameTimes: number[]; drawTimes: number[]; decodes: number; recording: boolean };
    record.recording = false;
    return { frames: record.frameTimes.slice(1).map((time, index) => time - (record.frameTimes[index] ?? time)), draws: record.drawTimes, decodes: record.decodes };
  });
  const percentile = (values: number[], share: number) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
  };
  const stats = (values: number[]) => `median ${percentile(values, 0.5).toFixed(1)}, 95th percentile ${percentile(values, 0.95).toFixed(1)}, worst ${percentile(values, 1).toFixed(1)}`;
  const longest = [...frames].sort((a, b) => b - a).slice(0, 6).map((gap) => gap.toFixed(0)).join(', ');
  const renders = Number(await canvas.getAttribute('data-renders')) - rendersBefore;
  console.log(`heavy drag, picture ${picture} px: frame ms over ${String(frames.length)} frames: ${stats(frames)}; renderSlide and copy ms over ${String(draws.length)} draws: ${stats(draws)}; pointer moves ${String(moves)}, slide renders ${String(renders)}, pictures decoded ${String(decodes)}; longest frames ${longest} ms`);
  // Frame times step by 0.1 ms, so one sixtieth of a second reads 16.6 to 16.8; a missed frame reads 25 or more.
  const frameLimit = perfLimit(16.9, 'time');
  expect(percentile(frames, 0.5)).toBeLessThan(frameLimit);
  expect(percentile(frames, 0.95)).toBeLessThan(frameLimit);
  // Each pointer move draws the slide again, unless two moves fall in one frame.
  expect(renders).toBeGreaterThanOrEqual(moves * perfLimit(0.8, 'ratio'));
  await expect(page.getByRole('button', { name: /warning/ })).toBeHidden();
});
