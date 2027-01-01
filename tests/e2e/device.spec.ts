import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { DeviceLayer, Project } from '../../src/shared/model/types';
import { pauseClock } from './clock';
import { addPictures, chooseDrawnFiles, drawFiles } from './images';
import { holdKey } from './keys';
import { close, editorStore, launch, type Launched } from './launch';
import { canvasCorner, strayMove } from './pointer';
import { expectPicture, fieldParts, settle, zoomSettled } from './settle';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

const project = async (page: Page): Promise<Project> => (await editorStore(page)).evaluate((store) => store.getState().project);
const devices = async (page: Page): Promise<DeviceLayer[]> => (await project(page)).slides[0]?.layers.filter((layer) => layer.type === 'device') ?? [];
const device = async (page: Page): Promise<DeviceLayer> => {
  const [first] = await devices(page);
  if (!first) throw new Error('no device on the slide');
  return first;
};
const panel = (page: Page) => page.getByRole('tabpanel', { name: 'Device' });
const button = (page: Page, name: string | RegExp) => panel(page).getByRole('button', { name, exact: true });
const announcement = (page: Page) => page.getByTestId('announcement');
const undo = (page: Page) => page.getByRole('button', { name: /^Undo/ });
const redo = (page: Page) => page.getByRole('button', { name: /^Redo/ });
const field = (page: Page, name: string) => panel(page).getByRole('spinbutton', { name, exact: true });
const slider = (page: Page, name: string) => panel(page).getByRole('slider', { name: `${name} slider` });
const largePhone = 'Phone 6.9", island';
// Scrollbars that take width, as on Windows and Linux; macOS shows them so only with a mouse, or when told to for this one launch.
const wideScrollbars = process.platform === 'darwin' ? ['-AppleShowScrollBars', 'Always'] : [];
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

/** Gives the page this size in CSS pixels, whatever the window's frame takes on this system. */
const setPageSize = async ({ app, page }: Launched, size: { width: number; height: number }): Promise<void> => {
  await app.evaluate(({ BrowserWindow }, { width, height }) => {
    const [window] = BrowserWindow.getAllWindows();
    if (!window) return;
    const [outerWidth = 0, outerHeight = 0] = window.getSize();
    const [pageWidth = 0, pageHeight = 0] = window.getContentSize();
    // macOS cuts a window to the work area, but never below its minimum.
    window.setMinimumSize(width + outerWidth - pageWidth, height + outerHeight - pageHeight);
    window.setContentSize(width, height);
  }, size);
  await expect.poll(() => page.evaluate(() => ({ width: innerWidth, height: innerHeight }))).toEqual(size);
  await settle(page);
};

const open = async (page: Page): Promise<void> => {
  await page.getByRole('tab', { name: 'Device' }).click();
  await expect(panel(page)).toBeVisible();
};
const openWithDevice = async (page: Page): Promise<void> => {
  await open(page);
  await button(page, largePhone).click();
  await expect(button(page, 'Change model')).toBeVisible();
};

/** Zooms in to `zoom`, so the drawn size does not depend on the window; the fitted zoom it starts from does. */
const zoomTo = async (page: Page, zoom: string): Promise<void> => {
  const strip = page.getByTestId('strip');
  for (let i = 0; i < 10 && (await strip.getAttribute('data-zoom')) !== zoom; i += 1) await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(strip).toHaveAttribute('data-zoom', zoom);
  await zoomSettled(page);
};

/** Runs the action, then checks that one undo gives back the project from before it and one redo the project after it. */
const oneStep = async (page: Page, act: () => Promise<void>): Promise<void> => {
  const before = await project(page);
  await act();
  const after = await project(page);
  expect(after).not.toEqual(before);
  await undo(page).click();
  expect(await project(page)).toEqual(before);
  await redo(page).click();
  expect(await project(page)).toEqual(after);
};

const picture = (page: Page): Promise<string> =>
  page.evaluate(() => document.querySelector<HTMLCanvasElement>('[role="option"][aria-current="true"] canvas.slide-canvas')?.toDataURL() ?? '');

// Presses the slider's thumb and moves it by a share of the track, without letting go.
const holdSlider = async (page: Page, name: string, share: number): Promise<void> => {
  const track = slider(page, name);
  await track.scrollIntoViewIfNeeded();
  await settle(page);
  const box = await track.boundingBox();
  if (!box) throw new Error(`no ${name} slider`);
  const part = await track.evaluate((node) => {
    const input = node as HTMLInputElement;
    return (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min));
  });
  const thumb = 16;
  const from = box.x + thumb / 2 + part * (box.width - thumb);
  await page.mouse.move(from, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(from + share * box.width, box.y + box.height / 2, { steps: 6 });
};

test('adds a device from the picker of an empty slide by pointer or keyboard, as one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await expect(panel(page)).toContainText('This slide has no device yet.');
  await oneStep(page, () => button(page, 'Tablet 13"').click());
  const [added] = await devices(page);
  expect(added).toMatchObject({ deviceId: 'tablet-13', finishId: 'slate', rotation: 0, style: 'flat', screenshotAsset: null });
  await undo(page).click();

  // One tab stop: the arrow keys move between models, also across the rows of two kinds.
  const picker = panel(page).getByRole('group', { name: 'Model', exact: true });
  await button(page, 'Generic phone').focus();
  await expect(picker.locator('[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await expect(button(page, largePhone)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(button(page, 'Phone 9 by 16, punch-hole')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(button(page, 'Foldable, open')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(button(page, 'Phone 9 by 16, punch-hole')).toBeFocused();
  await page.keyboard.press('End');
  await expect(button(page, 'Frameless')).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  expect(await device(page)).toMatchObject({ deviceId: 'phone-6-9-island' });
  await expect(panel(page)).toBeFocused();
  await expect(announcement(page)).toHaveText('Phone 6.9", island added to the slide.');
});

test('changes the model and keeps the finish when the new model has it, the screenshot, the tilt and the centre', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page);
  await button(page, 'Generic phone').click();
  await panel(page).getByRole('radio', { name: 'Silver' }).check();
  await panel(page).getByRole('radio', { name: '3D' }).check();
  await button(page, 'Change model').click();
  await expect(button(page, 'Generic phone')).toHaveAttribute('aria-pressed', 'true');
  const before = await device(page);
  await oneStep(page, () => button(page, 'Laptop 16 by 10').click());
  const laptop = await device(page);
  expect(laptop).toMatchObject({ deviceId: 'laptop-16x10', finishId: 'silver', style: '3d', tilt: before.tilt });
  expect(laptop.w).toBeGreaterThan(laptop.h);
  expect(laptop.x + laptop.w / 2).toBeCloseTo(before.x + before.w / 2, 3);
  expect(laptop.y + laptop.h / 2).toBeCloseTo(before.y + before.h / 2, 3);
  await expect(panel(page).getByRole('radio', { name: 'Silver' })).toBeChecked();
  await button(page, 'Watch').focus();
  await page.keyboard.press('Enter');
  expect(await device(page)).toMatchObject({ deviceId: 'watch', finishId: 'night' });
  await expect(button(page, 'Watch')).toBeFocused();
  await expect(announcement(page)).toHaveText('Model: Watch.');
});

test('changes the finish and the style by pointer and by keyboard', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await oneStep(page, () => panel(page).getByRole('radio', { name: 'Mist' }).check());
  expect((await device(page)).finishId).toBe('mist');
  await panel(page).getByRole('radio', { name: 'Mist' }).focus();
  await page.keyboard.press('ArrowRight');
  expect((await device(page)).finishId).toBe('dune');
  await expect(announcement(page)).toHaveText('Dune finish.');

  await oneStep(page, () => panel(page).getByRole('radio', { name: '3D' }).check());
  const turned = await device(page);
  expect(turned.style).toBe('3d');
  expect(turned.tilt).not.toEqual({ x: 0, y: 0 });
  await panel(page).getByRole('radio', { name: '3D' }).focus();
  await page.keyboard.press('ArrowLeft');
  expect((await device(page)).style).toBe('flat');
  await expect(panel(page)).toContainText('Changing a tilt turns it 3D.');
});

test('applies each layout to the device in one undo step, adding the second device a pair needs', async () => {
  launched = await launch();
  const { page } = launched;
  const { assets } = await addPictures(page, [{ width: 1320, height: 2868, colour: '#2F6FED', detail: 0 }]);
  await openWithDevice(page);
  await panel(page).getByRole('group', { name: 'Library images' }).getByRole('button').click();
  const layouts = panel(page).getByRole('group', { name: 'Layout' });
  await expect(layouts.getByRole('button', { name: 'Centre' })).toHaveAttribute('aria-pressed', 'true');

  await oneStep(page, () => layouts.getByRole('button', { name: 'Floating' }).click());
  expect(await device(page)).toMatchObject({ style: '3d', rotation: 10 });
  await expect(announcement(page)).toHaveText('Floating layout applied.');
  await oneStep(page, () => layouts.getByRole('button', { name: 'Cropped bottom' }).click());
  const cropped = await device(page);
  expect(cropped).toMatchObject({ style: 'flat', rotation: 0, tilt: { x: 0, y: 0 } });
  expect(cropped.y + cropped.h).toBeGreaterThan(2868);

  await oneStep(page, () => layouts.getByRole('button', { name: 'Angled pair' }).click());
  const [added, first] = await devices(page);
  expect(added).toMatchObject({ screenshotAsset: null, deviceId: 'phone-6-9-island', rotation: -5 });
  expect(first).toMatchObject({ screenshotAsset: assets[0]?.sha256, rotation: 5 });

  // By keyboard, with both devices placed and none added.
  await layouts.getByRole('button', { name: 'Angled pair' }).focus();
  await expect(layouts.locator('[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('End');
  await expect(layouts.getByRole('button', { name: 'Duo' })).toBeFocused();
  await page.keyboard.press('Enter');
  expect((await devices(page)).map((layer) => layer.rotation)).toEqual([0, 0]);

  // A layout for one leaves the other device alone and says so.
  const [other] = await devices(page);
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  expect((await devices(page))[0]).toEqual(other);
  await expect(announcement(page)).toHaveText('Centre layout applied. This layout places one device. The other device stays where it was.');
  await expect(panel(page)).toContainText('The other device stays where it was.');
});

test('sets each number by typing, by arrow key and by one slider drag, which is one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  const numbers: [name: string, typed: string, read: (layer: DeviceLayer) => number, expected: number][] = [
    ['Size', '40', (layer) => Math.max(layer.w / 1320, layer.h / 2868), 0.4],
    ['Centre X', '25', (layer) => (layer.x + layer.w / 2) / 1320, 0.25],
    ['Centre Y', '75', (layer) => (layer.y + layer.h / 2) / 2868, 0.75],
    ['Rotation', '-45', (layer) => layer.rotation, -45],
    ['Tilt X', '35', (layer) => layer.tilt.x, 35],
    ['Tilt Y', '-35', (layer) => layer.tilt.y, -35],
  ];
  for (const [name, typed, read, expected] of numbers) {
    const start = read(await device(page));
    await oneStep(page, async () => {
      await holdSlider(page, name, 0.2);
      await page.mouse.up();
    });
    expect(read(await device(page)), `${name} dragged`).toBeGreaterThan(start);
    await field(page, name).fill(typed);
    await field(page, name).press('Enter');
    expect(read(await device(page)), name).toBeCloseTo(expected, 2);
    await field(page, name).press(typed.startsWith('-') ? 'ArrowUp' : 'ArrowDown');
    expect(read(await device(page)), `${name} stepped`).not.toBeCloseTo(expected, 3);
  }
  // A tilt typed out of range stops at the end of the range.
  await field(page, 'Tilt X').fill('90');
  await field(page, 'Tilt X').press('Enter');
  expect((await device(page)).tilt.x).toBe(35);
  expect((await device(page)).style).toBe('3d');
});

// The slider covers a quarter of the turns the field takes.
test('drags the Rotation slider to the same value when a move without a pressed button arrives in the middle', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  const drag = async (stray: boolean): Promise<number> => {
    await holdSlider(page, 'Rotation', -0.1);
    if (stray) await strayMove(page, await canvasCorner(page));
    const box = await slider(page, 'Rotation').boundingBox();
    if (!box) throw new Error('no Rotation slider');
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
    await page.mouse.up();
    const { rotation } = await device(page);
    await undo(page).click();
    expect((await device(page)).rotation).toBe(0);
    return rotation;
  };
  const native = await drag(false);
  expect(native).toBeLessThan(-20);
  expect(await drag(true)).toBe(native);
});

test('reads a changed number out once it has been still a while', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await openWithDevice(page);
  await page.clock.runFor(1000);
  await field(page, 'Rotation').focus();
  for (let press = 0; press < 3; press += 1) await page.keyboard.press('ArrowUp');
  await page.clock.runFor(1000);
  await expect(announcement(page)).toHaveText('Rotation 3 °');
  await undo(page).click();
  expect((await device(page)).rotation).toBe(0);
});

for (const ratio of [1, 2])
  test(`draws a device softer while its size is dragged, and as sharp as ever once it is let go, at ${String(ratio)} device pixels per CSS pixel`, async () => {
    launched = await launch([`--force-device-scale-factor=${String(ratio)}`]);
    const { page } = launched;
    await openWithDevice(page);
    // A device with fewer pixels than a draft may have is drawn in full during the drag too; at 200% it has more on every screen.
    await zoomTo(page, '2');
    await holdSlider(page, 'Size', 0.05);
    const held = await device(page);
    await settle(page);
    const draft = await picture(page);
    await page.mouse.up();
    expect(await device(page)).toEqual(held);
    await expect.poll(() => picture(page)).not.toBe(draft);
    await settle(page);
    const released = await picture(page);
    // The same project drawn again with no drag near it.
    await undo(page).click();
    await expect.poll(() => picture(page)).not.toBe(released);
    await redo(page).click();
    await expectPicture(() => picture(page), released, 'the redo draws the picture from after the drag again');
  });

test('draws a device as sharp while its tilt, glare or turn is dragged as once it is let go', async () => {
  launched = await launch(['--force-device-scale-factor=1']);
  const { page } = launched;
  await openWithDevice(page);
  await button(page, 'Glare').click();
  // At this size a device drawn as a draft would show, and it still has few enough pixels to be drawn in full during these drags.
  await zoomTo(page, '1.5');
  for (const name of ['Tilt Y', 'Glare strength', 'Rotation']) {
    await holdSlider(page, name, 0.1);
    await settle(page);
    const held = await picture(page);
    await page.mouse.up();
    await settle(page);
    expect((await picture(page)) === held, name).toBe(true);
  }
});

test('turns the frame shadow and the glare on and off, and changes and resets the shadow', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await expect(button(page, 'Frame shadow')).toHaveAttribute('aria-pressed', 'true');
  await oneStep(page, async () => {
    await field(page, 'Shadow blur').fill('120');
    await field(page, 'Shadow blur').press('Enter');
  });
  expect((await device(page)).shadow).toMatchObject({ blur: 120, colour: '#00000059' });
  await oneStep(page, () => button(page, 'Use the soft shadow').click());
  expect((await device(page)).shadow).toBeUndefined();
  await oneStep(page, () => button(page, 'Frame shadow').click());
  expect((await device(page)).frameShadow).toBe(false);
  await expect(field(page, 'Shadow blur')).toHaveCount(0);

  await button(page, 'Glare').focus();
  await page.keyboard.press('Space');
  expect((await device(page)).glare).toBe(true);
  await oneStep(page, async () => {
    await holdSlider(page, 'Glare strength', 0.3);
    await page.mouse.up();
  });
  expect((await device(page)).glareStrength).toBeGreaterThan(0.6);
});

test('replaces, fits, pans, zooms, resets and removes the screenshot', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await drawFiles(page, [{ width: 800, height: 800, colour: '#22B07D', detail: 0, name: 'Square.png' }, { width: 1320, height: 2868, colour: '#2F6FED', detail: 0, name: 'Home.png' }]);
  await chooseDrawnFiles(page, 'device-image-file');
  await expect(button(page, 'Replace')).toBeVisible();
  const { assets } = await project(page);
  const hashOf = (name: string) => assets.find((asset) => asset.name === name)?.sha256;
  expect((await device(page)).screenshotAsset).toBe(hashOf('Square.png'));
  await expect(undo(page)).toHaveAccessibleName('Undo Set screenshot');

  const library = panel(page).getByRole('group', { name: 'Library images' });
  await expect(library.getByRole('button', { name: 'Square.png' })).toHaveAttribute('aria-pressed', 'true');
  await library.getByRole('button', { name: 'Square.png' }).focus();
  await page.keyboard.press('ArrowRight');
  await oneStep(page, () => page.keyboard.press('Enter'));
  expect((await device(page)).screenshotAsset).toBe(hashOf('Home.png'));

  await oneStep(page, () => panel(page).getByRole('radio', { name: 'Show all' }).check());
  expect((await device(page)).screenshotFit).toBe('contain');
  await oneStep(page, async () => {
    await holdSlider(page, 'Zoom', 0.2);
    await page.mouse.up();
  });
  expect((await device(page)).screenshotScale).toBeGreaterThan(1.3);
  await oneStep(page, async () => {
    await field(page, 'Pan X').fill('-25');
    await field(page, 'Pan X').press('Enter');
  });
  expect((await device(page)).screenshotOffset.x).toBeLessThan(0);
  await expect(field(page, 'Pan X')).toHaveValue('-25');
  await oneStep(page, () => button(page, 'Reset zoom and pan').click());
  expect(await device(page)).toMatchObject({ screenshotScale: 1, screenshotOffset: { x: 0, y: 0 } });
  await expect(button(page, 'Reset zoom and pan')).toHaveAttribute('aria-disabled', 'true');

  await button(page, 'Remove').focus();
  await page.keyboard.press('Enter');
  expect((await device(page)).screenshotAsset).toBeNull();
  await expect(announcement(page)).toHaveText('Screenshot removed.');
  await expect(button(page, 'Add image')).toBeFocused();
  await undo(page).click();
  expect((await device(page)).screenshotAsset).toBe(hashOf('Home.png'));
});

for (const size of [{ width: 1084, height: 635 }, { width: 1084, height: 655 }, { width: 1100, height: 668 }, { width: 1280, height: 873 }])
  test(`turns the status bar on, edits its time, battery and tone, and turns it off, one undo step each, on a page of ${String(size.width)} by ${String(size.height)}`, async () => {
    launched = await launch(['--force-device-scale-factor=1', ...wideScrollbars]);
    const { page } = launched;
    await setPageSize(launched, size);
    await openWithDevice(page);
    const toggle = button(page, 'Status bar');
    const time = panel(page).getByRole('textbox', { name: 'Time', exact: true });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    // A picture still drawn for another zoom changes by itself later.
    await zoomSettled(page);
    const bare = await picture(page);
    await oneStep(page, () => toggle.click());
    expect((await device(page)).statusBar).toEqual({ time: '9:41', battery: 100, tone: 'light' });
    await expect.poll(() => picture(page)).not.toBe(bare);

    await oneStep(page, async () => {
      await time.fill(' 10:08 ');
      await time.press('Enter');
    });
    expect((await device(page)).statusBar?.time).toBe('10:08');
    // A field left empty keeps the time.
    await time.fill('  ');
    await time.press('Tab');
    await expect(time).toHaveValue('10:08');
    expect((await device(page)).statusBar?.time).toBe('10:08');

    await oneStep(page, async () => {
      await holdSlider(page, 'Battery', -0.4);
      await page.mouse.up();
    });
    const dragged = (await device(page)).statusBar?.battery ?? 0;
    expect(dragged).toBeGreaterThan(40);
    expect(dragged).toBeLessThan(80);
    await oneStep(page, async () => {
      await field(page, 'Battery').fill('15');
      await field(page, 'Battery').press('Enter');
    });
    await panel(page).getByRole('radio', { name: 'Light', exact: true }).focus();
    await oneStep(page, () => panel(page).getByRole('radio', { name: 'Dark', exact: true }).check());
    expect((await device(page)).statusBar).toEqual({ time: '10:08', battery: 15, tone: 'dark' });

    await toggle.focus();
    await page.keyboard.press('Space');
    expect(await device(page)).not.toHaveProperty('statusBar');
    await expect(time).toHaveCount(0);
    await undo(page).click();
    expect((await device(page)).statusBar).toEqual({ time: '10:08', battery: 15, tone: 'dark' });
  });

test('starts the status bar dark on a pale screenshot', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await drawFiles(page, [{ width: 660, height: 1434, colour: '#F4F6FA', detail: 0, name: 'Pale.png' }]);
  await chooseDrawnFiles(page, 'device-image-file');
  await expect(button(page, 'Replace')).toBeVisible();
  // The tone is known once the small picture has been read.
  await expect(async () => {
    await button(page, 'Status bar').click();
    const { statusBar } = await device(page);
    await undo(page).click();
    expect(statusBar?.tone).toBe('dark');
  }).toPass();
});

test('starts the status bar in the tone for what the fit, the zoom and the pan leave under it', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await drawFiles(page, [{ width: 1080, height: 1920, colour: '#F4F6FA', detail: 0, name: 'Pale.png' }]);
  await chooseDrawnFiles(page, 'device-image-file');
  await expect(button(page, 'Replace')).toBeVisible();
  const toneWith = async (patch: Pick<DeviceLayer, 'screenshotFit' | 'screenshotScale' | 'screenshotOffset'> & { deviceId?: string }) => {
    await (await editorStore(page)).evaluate((store, next) => {
      const [first] = store.getState().project.slides[0]?.layers ?? [];
      if (first) store.dispatch({ type: 'setLayerProps', layerIds: [first.id], patch: { type: 'device', ...next } });
    }, patch);
    await button(page, 'Status bar').click();
    const { statusBar } = await device(page);
    await undo(page).click();
    return statusBar?.tone;
  };
  const middle = { x: 0, y: 0 };
  // The tone is known once the small picture has been read.
  await expect.poll(() => toneWith({ screenshotFit: 'cover', screenshotScale: 1, screenshotOffset: middle })).toBe('dark');
  // The whole picture is lower than the screen and leaves a black strip above it.
  expect(await toneWith({ screenshotFit: 'contain', screenshotScale: 1, screenshotOffset: middle })).toBe('light');
  expect(await toneWith({ screenshotFit: 'contain', screenshotScale: 1.5, screenshotOffset: middle })).toBe('dark');
  expect(await toneWith({ screenshotFit: 'cover', screenshotScale: 1, screenshotOffset: { x: 0, y: 600 } })).toBe('light');
  // Black under the time only: light marks are weak on the pale side, dark ones would be lost on the black one.
  expect(await toneWith({ screenshotFit: 'cover', screenshotScale: 1, screenshotOffset: { x: 380, y: 0 } })).toBe('light');
  // On a wider screen the whole picture leaves black strips at the sides, where the time and the marks stand.
  expect(await toneWith({ deviceId: 'generic-tablet', screenshotFit: 'contain', screenshotScale: 1, screenshotOffset: middle })).toBe('light');
});

test('takes hidden characters out of a pasted time and keeps its first eight characters', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await button(page, 'Status bar').click();
  const time = panel(page).getByRole('textbox', { name: 'Time', exact: true });
  await time.fill('\u202E14\u200B:\u000709\uFEFF');
  await expect(time).toHaveValue('14:09');
  await time.press('Enter');
  expect((await device(page)).statusBar?.time).toBe('14:09');
  await time.fill('\u202E\u200B');
  await time.press('Enter');
  await expect(time).toHaveValue('14:09');
  expect((await device(page)).statusBar?.time).toBe('14:09');
  await time.fill('𝟙'.repeat(9));
  await time.press('Enter');
  expect((await device(page)).statusBar?.time).toBe('𝟙'.repeat(8));
});

test('refuses a key in the middle of a full time field, which keeps its text and its caret', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await button(page, 'Status bar').click();
  const time = panel(page).getByRole('textbox', { name: 'Time', exact: true });
  const caret = () => time.evaluate((node) => (node as HTMLInputElement).selectionStart);
  await time.fill('12345678');
  await time.press('Home');
  await time.press('ArrowRight');
  await time.press('9');
  await expect(time).toHaveValue('12345678');
  expect(await caret()).toBe(1);
  // A key that replaces a character still fits.
  await time.press('Shift+ArrowRight');
  await time.press('9');
  await expect(time).toHaveValue('19345678');
  expect(await caret()).toBe(2);
});

test('keeps text composed with an input method in the time field, cut to eight characters only once it is chosen', async () => {
  launched = await launch();
  const { app, page } = launched;
  await openWithDevice(page);
  await button(page, 'Status bar').click();
  const time = panel(page).getByRole('textbox', { name: 'Time', exact: true });
  // A window that loses the system focus ends its composition, and the app of another test may take that focus at any moment; a hidden window has none to lose.
  await app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    window?.webContents.setBackgroundThrottling(false);
    window?.hide();
  });
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isFocused())).toBe(false);
  const cdp = await page.context().newCDPSession(page);
  const spell = async (letters: string) => {
    for (let k = 1; k <= letters.length; k += 1) await cdp.send('Input.imeSetComposition', { text: letters.slice(0, k), selectionStart: k, selectionEnd: k });
  };
  for (const [before, chosen, after] of [
    ['', '下午', '下午'],
    ['9:41', '下午', '9:41下午'],
    ['12345678', '下午', '12345678'],
    ['123456', '下午', '123456下午'],
    ['1234567', '下午', '1234567下'],
    ['12:30', '\u200B下午好吗', '12:30下午好'],
  ] as const) {
    await time.fill(before);
    await spell('xiawu');
    await expect(time).toHaveValue(`${before}xiawu`);
    const saved = (await device(page)).statusBar?.time;
    // While composing, this key belongs to the input method.
    await time.press('Enter');
    await expect(time).toHaveValue(`${before}xiawu`);
    expect((await device(page)).statusBar?.time).toBe(saved);
    await cdp.send('Input.insertText', { text: chosen });
    await expect(time).toHaveValue(after);
    await time.press('Enter');
    expect((await device(page)).statusBar?.time).toBe(after);
  }
});

test('shows differing status bars as mixed, changes them together and offers none for a watch or a laptop', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await panel(page).getByRole('group', { name: 'Layout' }).getByRole('button', { name: 'Angled pair' }).click();
  const setFirst = async (patch: Pick<Partial<DeviceLayer>, 'deviceId' | 'statusBar'>): Promise<void> => {
    await (await editorStore(page)).evaluate((store, next) => {
      const [first] = store.getState().project.slides[0]?.layers ?? [];
      if (first) store.dispatch({ type: 'setLayerProps', layerIds: [first.id], patch: { type: 'device', ...next } });
      store.dispatch({ type: 'clearSelection' });
    }, patch);
  };
  const bars = async () => (await devices(page)).map((layer) => layer.statusBar);
  const first = { time: '7:30', battery: 20, tone: 'dark' } as const;
  await setFirst({ statusBar: first });
  await expect(button(page, 'Status bar')).toHaveAttribute('aria-pressed', 'mixed');
  await oneStep(page, () => button(page, 'Status bar').click());
  expect(await bars()).toEqual([first, { time: '9:41', battery: 100, tone: 'light' }]);

  const time = panel(page).getByRole('textbox', { name: 'Time', exact: true });
  await expect(time).toHaveValue('');
  await expect(time).toHaveAttribute('placeholder', 'Mixed');
  await expect(slider(page, 'Battery')).toHaveAttribute('aria-valuetext', 'Mixed');
  for (const tone of ['Light', 'Dark']) await expect(panel(page).getByRole('radio', { name: tone, exact: true })).not.toBeChecked();
  await oneStep(page, async () => {
    await field(page, 'Battery').fill('60');
    await field(page, 'Battery').press('Enter');
  });
  expect(await bars()).toEqual([{ ...first, battery: 60 }, { time: '9:41', battery: 60, tone: 'light' }]);

  // The watch takes no part; without another device the section has no switch.
  await setFirst({ deviceId: 'watch' });
  await expect(time).toHaveValue('9:41');
  for (const model of ['Watch', 'Laptop 16 by 10']) {
    if ((await button(page, 'Change model').getAttribute('aria-expanded')) !== 'true') await button(page, 'Change model').click();
    await button(page, model).click();
    await expect(button(page, 'Status bar')).toHaveCount(0);
    await expect(time).toHaveCount(0);
  }
});

test('shows a mixed state for devices that differ and applies a change to all of them', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await panel(page).getByRole('group', { name: 'Layout' }).getByRole('button', { name: 'Angled pair' }).click();
  await (await editorStore(page)).evaluate((store) => {
    const [first] = store.getState().project.slides[0]?.layers ?? [];
    if (first) store.dispatch({ type: 'setLayerProps', layerIds: [first.id], patch: { type: 'device', deviceId: 'watch', finishId: 'rose', glare: true } });
    store.dispatch({ type: 'clearSelection' });
  });
  await expect(panel(page)).toContainText('No device is selected, so changes apply to all 2 devices on this slide.');
  await expect(panel(page)).toContainText('Different models');
  await expect(button(page, 'Glare')).toHaveAttribute('aria-pressed', 'mixed');
  await expect(slider(page, 'Rotation')).toHaveAttribute('aria-valuetext', 'Mixed');
  await expect(panel(page).getByRole('radio', { name: '3D' })).toBeChecked();
  await oneStep(page, async () => {
    await field(page, 'Rotation').fill('8');
    await field(page, 'Rotation').press('Enter');
  });
  expect((await devices(page)).map((layer) => layer.rotation)).toEqual([8, 8]);
  await button(page, 'Change model').click();
  await oneStep(page, () => button(page, 'Foldable, folded').click());
  expect((await devices(page)).map((layer) => layer.deviceId)).toEqual(['foldable-folded', 'foldable-folded']);

  // With one selected, only that one changes.
  await (await editorStore(page)).evaluate((store) => {
    store.dispatch({ type: 'select', layerIds: [store.getState().project.slides[0]?.layers[1]?.id ?? ''] });
  });
  await panel(page).getByRole('radio', { name: 'Flat' }).check();
  expect((await devices(page)).map((layer) => layer.style)).toEqual(['3d', 'flat']);
});

test('says that a model or finish is not in the pack and lets another be picked', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  const change = async (patch: { deviceId?: string; finishId?: string; locked?: boolean }) => {
    await (await editorStore(page)).evaluate((store, next) => {
      const { locked, ...rest } = next;
      const layerIds = [store.getState().project.slides[0]?.layers[0]?.id ?? ''];
      store.dispatch({ type: 'setLayerProps', layerIds, patch: { type: 'device', ...rest, ...(locked === undefined ? {} : { locked }) } });
    }, patch);
  };
  await change({ deviceId: 'from-another-pack', finishId: 'plum' });
  await expect(panel(page)).toContainText('This model is not available here');
  await expect(panel(page)).toContainText('from-another-pack');
  await expect(slider(page, 'Size')).toBeEnabled();
  await button(page, 'Change model').click();
  await button(page, largePhone).click();
  expect(await device(page)).toMatchObject({ deviceId: 'phone-6-9-island', finishId: 'basalt' });

  await change({ finishId: 'plum' });
  await expect(panel(page)).toContainText('This finish is not available here');
  await panel(page).getByRole('radio', { name: 'Dune' }).check();
  await expect(panel(page)).not.toContainText('not available here');

  await change({ locked: true });
  await expect(panel(page)).toContainText('locked layer keeps its look and place');
  await expect(slider(page, 'Size')).toBeDisabled();
  await expect(panel(page).getByRole('group', { name: 'Layout' }).getByRole('button', { name: 'Duo' })).toBeDisabled();
});

// Text or parts wider than their box, or a control that reaches past the section.
const overflowing = (page: Page): Promise<string[]> =>
  panel(page).evaluate((node) => {
    const edge = node.getBoundingClientRect();
    return [...node.querySelectorAll<HTMLElement>('.background-panel *')]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        if (box.width === 0 || element.closest('.visually-hidden, input[type="range"]')) return false;
        const cut = element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).display !== 'inline' && !element.matches('.background-image-name, input');
        return cut || box.right > edge.right + 0.5 || box.left < edge.left - 0.5;
      })
      .map((element) => `${element.className || element.tagName} ${element.textContent.slice(0, 30)}`);
  });
// Inputs are left out above, as their scrollWidth does not count a placeholder.
const cutFields = async (page: Page) => (await fieldParts(panel(page).locator('.number-box'), false)).filter(({ cut }) => cut.length > 0);

for (const { name, area, content } of [
  { name: 'a 1100 by 700 window', area: undefined, content: undefined },
  { name: 'a page of 1084 by 635', area: undefined, content: { width: 1084, height: 635 } },
  { name: 'a 1024 by 768 work area', area: '0,0,1024,768', content: undefined },
] as const) {
  test(`fits the section without overflow at ${name}, in dark and light`, async () => {
    launched = await launch(
      [...(area === undefined && content === undefined ? [] : ['--force-device-scale-factor=1']), ...wideScrollbars],
      undefined,
      area === undefined ? {} : { preload: join(import.meta.dirname, 'work-area.js'), env: { FRAMEQUILT_WORK_AREA: area } },
    );
    const { app, page } = launched;
    if (content) await setPageSize(launched, content);
    else if (area === undefined) {
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.setSize(1100, 700);
      });
    }
    await open(page);
    expect(await panel(page).evaluate((node) => (node as HTMLElement).offsetWidth - node.clientWidth), 'width of the scrollbar').toBeGreaterThan(0);
    expect(await overflowing(page), 'empty').toEqual([]);
    await button(page, 'Phone 9 by 16, punch-hole').click();
    await drawFiles(page, [{ width: 600, height: 1200, colour: '#2F6FED', detail: 0, name: 'A_long_picture_name_that_runs_on_and_on_and_on.png' }]);
    await chooseDrawnFiles(page, 'device-image-file');
    await expect(button(page, 'Replace')).toBeVisible();
    await button(page, 'Change model').click();
    await button(page, 'Glare').click();
    await button(page, 'Status bar').click();
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await settle(page);
      expect(await overflowing(page), colorScheme).toEqual([]);
      expect(await cutFields(page), colorScheme).toEqual([]);
      // Only the panel scrolls; the window never does.
      expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight), colorScheme).toBe(0);
    }
    await panel(page).getByRole('group', { name: 'Layout' }).getByRole('button', { name: 'Duo' }).click();
    await panel(page).getByRole('group', { name: 'Layout' }).getByRole('button', { name: 'Centre' }).click();
    await (await editorStore(page)).evaluate((store) => {
      const [first] = store.getState().project.slides[0]?.layers ?? [];
      if (first) store.dispatch({ type: 'setLayerProps', layerIds: [first.id], patch: { type: 'device', deviceId: 'a-model-from-an-old-file-with-a-long-id', locked: true } });
      store.dispatch({ type: 'clearSelection' });
    });
    expect(await overflowing(page), 'two devices, one locked').toEqual([]);
    expect(await cutFields(page), 'two devices, one locked').toEqual([]);

    await (await editorStore(page)).evaluate((store) => {
      const layers = store.getState().project.slides[0]?.layers.filter((layer) => layer.type === 'device') ?? [];
      const screenshotAsset = layers.find((layer) => layer.screenshotAsset !== null)?.screenshotAsset ?? null;
      layers.forEach(({ id }, at) => {
        // A locked layer takes no other change together with its unlocking.
        store.dispatch({ type: 'setLayerProps', layerIds: [id], patch: { locked: false } });
        store.dispatch({
          type: 'setLayerProps',
          layerIds: [id],
          patch: {
            type: 'device',
            deviceId: 'phone-6-9-island',
            screenshotAsset,
            screenshotScale: 1.5 + 0.5 * at,
            screenshotOffset: { x: 50 * at, y: 50 * at },
            tilt: { x: 10 * at, y: 10 * at },
            glare: true,
            glareStrength: 0.2 + 0.2 * at,
            statusBar: { time: '9:41', battery: 50 + 10 * at, tone: 'light' },
            frameShadow: true,
            shadow: { colour: '#000000', blur: 10 * at, offsetX: 10 * at, offsetY: 10 * at },
          },
        });
        store.dispatch({ type: 'resizeLayer', layerId: id, x: 200 * at, y: 200 * at, w: 400 + 200 * at, h: 800 + 400 * at });
        store.dispatch({ type: 'rotateLayers', layerIds: [id], rotation: 10 * at });
      });
    });
    const placeholders = () => panel(page).locator('.number-input').evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).placeholder));
    await expect.poll(placeholders, 'every value differs').toEqual(Array.from({ length: 14 }, () => 'Mixed'));
    expect(await overflowing(page), 'two devices that differ').toEqual([]);
    expect(await cutFields(page), 'two devices that differ').toEqual([]);
  });
}

test('gives every control of the section a name, a value and a state', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await button(page, 'Glare').click();
  await button(page, 'Status bar').click();
  await expect(panel(page)).toMatchAriaSnapshot(`
    - tabpanel "Device":
      - region "Model":
        - heading "Model" [level=3]
        - text: Phone 6.9", island
        - button "Change model"
      - region "Finish":
        - radiogroup "Finish":
          - radio "Basalt" [checked]
          - radio "Mist"
          - radio "Dune"
      - region "Screenshot":
        - button "Add image"
        - paragraph: The library has no images yet. Add one to use it here.
        - button "Status bar" [pressed]
        - group "Status bar":
          - textbox "Time": "9:41"
          - spinbutton "Battery": "100"
          - slider "Battery slider": "100"
          - radiogroup "Tone":
            - radio "Light" [checked]
            - radio "Dark"
      - region "Layout":
        - group "Layout":
          - button "Centre" [pressed]
          - button "Angled pair"
          - button "Cropped bottom"
          - button "Floating"
          - button "Duo"
      - region "Style":
        - radiogroup "Style":
          - radio "Flat" [checked]
          - radio "3D"
        - spinbutton "Tilt X": "0"
        - slider "Tilt X slider": "0"
        - spinbutton "Tilt Y": "0"
        - slider "Tilt Y slider": "0"
      - region "Size and position":
        - spinbutton "Size": "80"
        - slider "Size slider": "80"
        - spinbutton "Centre X": "50"
        - slider "Centre X slider": "50"
        - spinbutton "Centre Y": "50"
        - slider "Centre Y slider": "50"
        - spinbutton "Rotation": "0"
        - slider "Rotation slider": "0"
      - region "Shadow and glare":
        - button "Frame shadow" [pressed]
        - button "Glare" [pressed]
        - button /Shadow colour/
        - spinbutton "Shadow blur"
        - spinbutton "Shadow X offset"
        - spinbutton "Shadow Y offset"
        - spinbutton "Glare strength": "50"
        - slider "Glare strength slider": "50"
  `);
  // Units are read with the values.
  await expect(slider(page, 'Rotation')).toHaveAttribute('aria-valuetext', '0 °');
  await expect(slider(page, 'Size')).toHaveAttribute('aria-valuetext', '80 %');
  await button(page, 'Change model').click();
  await expect(panel(page).getByRole('group', { name: 'Model', exact: true })).toMatchAriaSnapshot(`
    - group "Model":
      - group "Phone":
        - button /Phone 6.9/ [pressed]
      - group "Foldable"
      - group "Tablet"
      - group "Watch"
      - group "Laptop"
      - group "Frameless"
  `);
});

/** Presses the keys that delete and nudge layers and checks that the slide stays as it is. */
const slideIgnoresKeys = async (page: Page): Promise<void> => {
  const before = await project(page);
  for (const key of ['Delete', 'Backspace', 'ArrowDown', 'ArrowRight']) await page.keyboard.press(key);
  expect(await project(page)).toEqual(before);
};
const addScreenshot = async (page: Page): Promise<void> => {
  await drawFiles(page, [{ width: 1320, height: 2868, colour: '#2F6FED', detail: 0, name: 'Home.png' }]);
  await chooseDrawnFiles(page, 'device-image-file');
  await expect(button(page, 'Replace')).toBeVisible();
};
const editBlur = async (page: Page): Promise<void> => {
  await field(page, 'Shadow blur').fill('120');
  await field(page, 'Shadow blur').press('Enter');
};

test('says once that the soft shadow is back, moves the focus to the shadow colour and keeps the keys off the slide', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await editBlur(page);
  await page.evaluate(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    const region = document.querySelector('[data-testid="announcement"]');
    if (region) new MutationObserver(() => { if (region.textContent) said.push(region.textContent); }).observe(region, { childList: true, characterData: true, subtree: true });
  });
  await button(page, 'Use the soft shadow').focus();
  await holdKey(page, 'Enter');
  expect((await device(page)).shadow).toBeUndefined();
  await expect(button(page, /^Shadow colour/)).toBeFocused();
  await expect(announcement(page)).toHaveText('Soft shadow in use.');
  await slideIgnoresKeys(page);
  expect(await page.evaluate(() => (window as unknown as { said: string[] }).said.filter((text) => text.startsWith('Soft shadow')))).toHaveLength(1);
  await page.keyboard.press('Tab');
  await expect(field(page, 'Shadow blur')).toBeFocused();
});

test('moves the focus to Add image once for a held key that removes the screenshot, and keeps the keys off the slide', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await addScreenshot(page);
  for (const library of ['open', 'closed']) {
    if (library === 'closed') {
      await undo(page).click();
      await expect(button(page, 'Replace')).toHaveAttribute('aria-expanded', 'false');
    }
    await button(page, 'Remove').focus();
    await holdKey(page, 'Enter');
    expect((await device(page)).screenshotAsset, library).toBeNull();
    await expect(button(page, 'Add image')).toBeFocused();
    await slideIgnoresKeys(page);
  }
});

const undoKey = async (page: Page): Promise<void> => { await page.keyboard.press(`${mod}+z`); };
const lockKey = async (page: Page): Promise<void> => { await page.keyboard.press(`${mod}+Shift+l`); };
// Each control that an undo or the lock takes away or turns off while it has the focus.
const lostControls: { name: string; prepare: (page: Page) => Promise<void>; control: (page: Page) => Locator; act: (page: Page) => Promise<void> }[] = [
  { name: 'any control when undo removes the device', prepare: async () => Promise.resolve(), control: (page) => button(page, 'Change model'), act: undoKey },
  {
    name: 'a finish that undo of a model change drops',
    prepare: async (page) => {
      await button(page, 'Change model').click();
      await button(page, 'Watch').click();
    },
    control: (page) => panel(page).getByRole('radio', { name: 'Night' }),
    act: undoKey,
  },
  { name: 'Remove when undo takes the screenshot away', prepare: addScreenshot, control: (page) => button(page, 'Remove'), act: undoKey },
  { name: 'the fit when undo takes the screenshot away', prepare: addScreenshot, control: (page) => panel(page).getByRole('radio', { name: 'Fill screen' }), act: undoKey },
  { name: 'the zoom when undo takes the screenshot away', prepare: addScreenshot, control: (page) => slider(page, 'Zoom'), act: undoKey },
  { name: 'Reset when undo takes the screenshot away', prepare: addScreenshot, control: (page) => button(page, 'Reset zoom and pan'), act: undoKey },
  { name: 'the soft shadow button when undo brings the soft shadow back', prepare: editBlur, control: (page) => button(page, 'Use the soft shadow'), act: undoKey },
  {
    name: 'the shadow colour when undo turns the shadow off',
    // Off, then on again: the undo gives back off.
    prepare: async (page) => {
      await button(page, 'Frame shadow').click();
      await button(page, 'Frame shadow').click();
    },
    control: (page) => button(page, /^Shadow colour/),
    act: undoKey,
  },
  { name: 'the status bar battery when undo turns the status bar off', prepare: async (page) => button(page, 'Status bar').click(), control: (page) => slider(page, 'Battery'), act: undoKey },
  { name: 'the glare strength when undo turns the glare off', prepare: async (page) => button(page, 'Glare').click(), control: (page) => slider(page, 'Glare strength'), act: undoKey },
  { name: 'a slider when the device is locked', prepare: async () => Promise.resolve(), control: (page) => slider(page, 'Size'), act: lockKey },
  { name: 'a layout when the device is locked', prepare: async () => Promise.resolve(), control: (page) => button(page, 'Centre'), act: lockKey },
  {
    name: 'a model when the device is locked',
    prepare: async (page) => button(page, 'Change model').click(),
    control: (page) => button(page, largePhone),
    act: lockKey,
  },
];
for (const { name, prepare, control, act } of lostControls) {
  test(`gives the focus to the section, and no key to the slide, from ${name}`, async () => {
    launched = await launch();
    const { page } = launched;
    await openWithDevice(page);
    await prepare(page);
    await control(page).focus();
    await expect(control(page)).toBeFocused();
    await act(page);
    await expect(panel(page)).toBeFocused();
    await slideIgnoresKeys(page);
  });
}

test('keeps the focus on an image of the library and on Add image when the device is locked, and both do nothing then', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await addScreenshot(page);
  const tile = panel(page).getByRole('group', { name: 'Library images' }).getByRole('button', { name: 'Home.png' });
  for (const control of [tile, button(page, 'Add image')]) {
    await control.focus();
    await lockKey(page);
    expect((await device(page)).locked).toBe(true);
    await expect(control).toBeFocused();
    await expect(control).toHaveAttribute('aria-disabled', 'true');
    const before = await project(page);
    await page.keyboard.press('Enter');
    expect(await project(page)).toEqual(before);
    await lockKey(page);
    await expect(control).not.toHaveAttribute('aria-disabled', 'true');
  }
});

test('keeps a size and a turn beyond the slider: a small drag of the label changes nothing and a key moves one step', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  for (const [name, beyond, unit] of [['Size', 320, '%'], ['Rotation', 120, '°']] as const) {
    await field(page, name).fill(String(beyond));
    await field(page, name).press('Enter');
    await expect(field(page, name)).toHaveValue(String(beyond));
    const before = await device(page);
    const label = await panel(page).locator('.number-label', { hasText: name }).boundingBox();
    if (!label) throw new Error(`no ${name} label`);
    await page.mouse.move(label.x + 10, label.y + label.height / 2);
    await page.mouse.down();
    await page.mouse.move(label.x + 11, label.y + label.height / 2);
    await page.mouse.up();
    expect(await device(page)).toEqual(before);
    for (const control of [field(page, name), slider(page, name)]) {
      await control.focus();
      await page.keyboard.press('ArrowUp');
      await expect(field(page, name)).toHaveValue(String(beyond + 1));
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await expect(field(page, name)).toHaveValue(String(beyond - 1));
      await page.keyboard.press('ArrowUp');
    }
    // The thumb rests at its end stop and still tells the true value.
    await expect(slider(page, name)).toHaveAttribute('aria-valuetext', `${String(beyond)} ${unit}`);
    expect(await slider(page, name).evaluate((node: HTMLInputElement) => node.value === node.max)).toBe(true);
  }
});

test('says once that a tilt turned a flat device 3D', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await openWithDevice(page);
  await page.clock.runFor(1000);
  await slider(page, 'Tilt X').focus();
  await page.keyboard.press('ArrowRight');
  await expect(panel(page).getByRole('radio', { name: '3D' })).toBeChecked();
  await page.clock.runFor(100);
  await expect(announcement(page)).toHaveText('3D style.');
  await page.clock.runFor(1000);
  await expect(announcement(page)).toHaveText('Tilt X 1 °');
  await page.keyboard.press('ArrowRight');
  await page.clock.runFor(100);
  await expect(announcement(page)).toHaveText('Tilt X 1 °');
});

const tiltX = async (page: Page) => {
  const box = await slider(page, 'Tilt X').boundingBox();
  if (!box) throw new Error('no Tilt X slider');
  return { at: (share: number) => box.x + box.width * share, y: box.y + box.height / 2 };
};

test('changes and says nothing when a slider of a locked device is dragged', async () => {
  launched = await launch();
  const { page } = launched;
  await pauseClock(page);
  await openWithDevice(page);
  await slider(page, 'Tilt X').scrollIntoViewIfNeeded();
  await lockKey(page);
  await expect(slider(page, 'Tilt X')).toBeDisabled();
  await page.clock.runFor(1000);
  const [before, said] = [await project(page), await announcement(page).textContent()];
  const { at, y } = await tiltX(page);
  await page.mouse.move(at(0.5), y);
  await page.mouse.down();
  await page.mouse.move(at(0.8), y, { steps: 3 });
  await page.mouse.up();
  await page.clock.runFor(1000);
  expect(await project(page)).toEqual(before);
  await expect(announcement(page)).toHaveText(said ?? '');
});

test('starts no slider drag from a press on a locked device, also once it is unlocked', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  const before = await device(page);
  await lockKey(page);
  await expect(slider(page, 'Tilt X')).toBeDisabled();
  await slider(page, 'Tilt X').scrollIntoViewIfNeeded();
  const { at, y } = await tiltX(page);
  await page.mouse.move(at(0.5), y);
  await page.mouse.down();
  await lockKey(page);
  await expect(slider(page, 'Tilt X')).toBeEnabled();
  await page.mouse.move(at(0.8), y, { steps: 3 });
  await page.mouse.up();
  expect(await device(page)).toEqual(before);
});

for (const stray of [false, true])
  test(`ends a slider drag when the device gets locked${stray ? ' after a move without a pressed button' : ''}, also once it is unlocked again`, async () => {
    launched = await launch();
    const { page } = launched;
    await pauseClock(page);
    await openWithDevice(page);
    await slider(page, 'Tilt X').scrollIntoViewIfNeeded();
    const before = await device(page);
    const { at, y } = await tiltX(page);
    await page.mouse.move(at(0.5), y);
    await page.mouse.down();
    if (stray) await strayMove(page, await canvasCorner(page));
    await lockKey(page);
    await expect(slider(page, 'Tilt X')).toBeDisabled();
    await page.clock.runFor(1000);
    const said = await announcement(page).textContent();
    await page.mouse.move(at(0.8), y, { steps: 3 });
    await page.clock.runFor(1000);
    await expect(announcement(page)).toHaveText(said ?? '');
    await lockKey(page);
    await expect(slider(page, 'Tilt X')).toBeEnabled();
    await page.mouse.move(at(0.9), y, { steps: 3 });
    await page.mouse.up();
    expect(await device(page)).toEqual(before);
  });

for (const stray of [false, true])
  test(`ends a slider drag when the device gets locked and unlocked while the pointer rests${stray ? ' after a move without a pressed button' : ''}, and keeps it as one undo step`, async () => {
    launched = await launch();
    const { page } = launched;
    await openWithDevice(page);
    await slider(page, 'Tilt X').scrollIntoViewIfNeeded();
    const before = await project(page);
    const { at, y } = await tiltX(page);
    await page.mouse.move(at(0.5), y);
    await page.mouse.down();
    if (stray) await strayMove(page, await canvasCorner(page));
    await page.mouse.move(at(0.6), y, { steps: 3 });
    const dragged = await project(page);
    expect(dragged).not.toEqual(before);
    await lockKey(page);
    await expect(slider(page, 'Tilt X')).toBeDisabled();
    await lockKey(page);
    await expect(slider(page, 'Tilt X')).toBeEnabled();
    await page.mouse.move(at(0.9), y, { steps: 3 });
    await page.mouse.up();
    expect(await project(page)).toEqual(dragged);
    // The unlock and the lock are a step each.
    await undo(page).click();
    await undo(page).click();
    expect(await project(page)).toEqual(dragged);
    await undo(page).click();
    expect(await project(page)).toEqual(before);
  });

test('keeps the line that changes apply to all devices in view down to the last control', async () => {
  launched = await launch();
  const { page } = launched;
  await openWithDevice(page);
  await button(page, 'Duo').click();
  await (await editorStore(page)).evaluate((store) => { store.dispatch({ type: 'clearSelection' }); });
  const line = panel(page).getByText('No device is selected, so changes apply to all 2 devices on this slide.');
  for (const control of [slider(page, 'Rotation'), button(page, 'Glare'), button(page, 'Change model')]) {
    await control.focus();
    await expect(line).toBeInViewport({ ratio: 1 });
    // The line does not lie over the control that has the focus.
    const [text, box] = [await line.boundingBox(), await control.boundingBox()];
    expect((box?.y ?? 0) >= (text?.y ?? 0) + (text?.height ?? 0)).toBe(true);
  }
});

for (const locked of [false, true])
  test(`never covers the control that Shift+Tab reaches with the line that stays in view${locked ? ', also when a locked device makes it taller' : ''}`, async () => {
    launched = await launch();
    const { app, page } = launched;
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(1100, 700);
    });
    await openWithDevice(page);
    await button(page, 'Duo').click();
    const [first] = await devices(page);
    await (await editorStore(page)).evaluate(
      (store, [id, lock]) => {
        store.dispatch({ type: 'setLayerProps', layerIds: [id], patch: { type: 'device', locked: lock } });
        store.dispatch({ type: 'clearSelection' });
      },
      [first?.id ?? '', locked] as const,
    );
    await panel(page).locator('button, input').last().focus();
    const covered: string[] = [];
    let stops = 0;
    for (;;) {
      await page.keyboard.press('Shift+Tab');
      await settle(page);
      const stop = await page.evaluate(() => {
        const control = document.activeElement;
        const line = document.querySelector('.device-scope');
        if (!line || !control?.closest('.background-panel')) return undefined;
        return { name: control.getAttribute('aria-label') ?? control.textContent, hidden: line.getBoundingClientRect().bottom - control.getBoundingClientRect().top };
      });
      if (!stop) break;
      stops += 1;
      if (stop.hidden > 0) covered.push(`${stop.name}: ${stop.hidden.toFixed(1)} px`);
    }
    expect(stops).toBeGreaterThan(20);
    expect(covered).toEqual([]);
  });
