import { mkdir, mkdtemp, readFile, rename, rm, truncate, writeFile } from 'node:fs/promises';
import { loadavg, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { DeviceLayer, ImageLayer, Project } from '../../src/shared/model/types';
import { pauseClock } from './clock';
import { holdKey } from './keys';
import { assetStore, close, editorStore, launch, root, type Bridge, type Launched } from './launch';
import { perfLimit } from './limits';
import { addPictures, chooseDrawnFiles, drawFiles, type FilesWindow, type Picture } from './images';
import { settle } from './settle';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

type Named = Picture & { name: string };

const svgText = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#E8590C"/></svg>';

/** Draws the pictures in the page and returns them as PNG file payloads for the file chooser. */
const pngFiles = async (page: Page, pictures: Named[]) => {
  await drawFiles(page, pictures);
  const encoded = await page.evaluate(async () => {
    const out: string[] = [];
    for (const file of (window as unknown as FilesWindow).testFiles) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      out.push(btoa(binary));
    }
    return out;
  });
  return pictures.map((picture, index) => ({ name: picture.name, mimeType: 'image/png', buffer: Buffer.from(encoded[index] ?? '', 'base64') }));
};

const onMac = process.platform === 'darwin';
const formats = onMac ? 'PNG, JPEG, WebP, AVIF, HEIC or SVG, up to 50 MB each' : 'PNG, JPEG, WebP, AVIF or SVG, up to 50 MB each';
const noDecoder = 'This system has no HEIC decoder that the app can use. Convert the picture to PNG or JPEG and add it again.';
const heicFile = async (fixture: string, name: string) => ({ name, mimeType: 'image/heic', buffer: await readFile(join(import.meta.dirname, '../fixtures/heic', `${fixture}.heic`)) });

const uploadsTab = (page: Page) => page.getByRole('tab', { name: 'Uploads' });
const grid = (page: Page) => page.getByRole('listbox', { name: 'Images in this project' });
const tiles = (page: Page) => grid(page).getByRole('option');
const undo = (page: Page) => page.getByRole('button', { name: /^Undo/ });
const slideFrame = (page: Page, index = 0) => page.getByRole('listbox', { name: 'Slides' }).getByRole('option').nth(index).locator('.slide-frame');

const project = async (page: Page): Promise<Project> => (await editorStore(page)).evaluate((store) => store.getState().project);
const layersOf = async (page: Page, index = 0) => (await project(page)).slides[index]?.layers ?? [];

const chooseFiles = async (page: Page, button: string, files: Awaited<ReturnType<typeof pngFiles>>) => {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: button, exact: true }).click();
  await (await chooser).setFiles(files);
};

// Short of the expect timeout, so a drag that goes wrong fails at the step that broke and says which one.
const dragStepLimit = 2_000;

type DropWindow = { testDropped?: boolean };

// Chromium drops a press's drag at any move with no button pressed, as a pointer the test does not drive can send between two
// commands. Sent in one main-process task, the press and the move that starts the drag reach the page with nothing between them.
const pointerDrag = async ({ app, page }: Launched, from: { x: number; y: number }, to: { x: number; y: number }) => {
  await page.evaluate(() => {
    const flag = window as unknown as DropWindow;
    flag.testDropped = false;
    window.addEventListener(
      'drop',
      () => {
        flag.testDropped = true;
      },
      { once: true, capture: true },
    );
  });
  const cdp = await page.context().newCDPSession(page);
  const drag: { dropped?: Promise<void> } = {};
  try {
    cdp.once('Input.dragIntercepted', ({ data }) => {
      drag.dropped = (async () => {
        for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', { type, ...to, data });
      })();
    });
    // The drag stays inside the page, so it needs no system drag session.
    await cdp.send('Input.setInterceptDrags', { enabled: true });
    await app.evaluate(({ BrowserWindow }, ends) => {
      const contents = BrowserWindow.getAllWindows()[0]?.webContents;
      if (!contents) throw new Error('no window');
      contents.sendInputEvent({ type: 'mouseDown', ...ends.from, button: 'left', clickCount: 1 });
      contents.sendInputEvent({ type: 'mouseMove', ...ends.to, button: 'left', modifiers: ['leftbuttondown'] });
    }, { from, to });
    await expect.poll(() => drag.dropped !== undefined, { message: 'the press on the source starts a drag', timeout: dragStepLimit }).toBe(true);
    await drag.dropped;
    // Chromium sends the page no drop when the last drag over was not accepted.
    await expect
      .poll(() => page.evaluate(() => (window as unknown as DropWindow).testDropped), {
        message: 'the page accepts the drag over the target, so the drop reaches it',
        timeout: dragStepLimit,
      })
      .toBe(true);
  } finally {
    await cdp.send('Input.setInterceptDrags', { enabled: false });
    await cdp.detach();
  }
};

/** Fires a drop of page-made files at a point of the window, with the drag events a real drop sends first. */
const dropAt = async (page: Page, at: { x: number; y: number }, pictures: Named[], extra: { text?: string; svg?: string } = {}) => {
  await drawFiles(page, pictures);
  await page.evaluate(
    ({ point, more, svg }) => {
      const data = new DataTransfer();
      for (const file of (window as unknown as FilesWindow).testFiles) data.items.add(file);
      if (more.svg) data.items.add(new File([svg], more.svg, { type: 'image/svg+xml' }));
      if (more.text) {
        data.setData('text/plain', more.text);
        data.setData('text/uri-list', more.text);
      }
      const target = document.elementFromPoint(point.x, point.y) ?? document.body;
      for (const type of ['dragenter', 'dragover', 'drop']) {
        target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, dataTransfer: data }));
      }
    },
    { point: at, more: extra, svg: svgText },
  );
};

const phone = (name: string, colour = '#3D5AFE'): Named => ({ name, width: 1290, height: 2796, colour, detail: 40 });

test('adds chosen files to the library, lists the refused ones by name with the reason, and undoes the import in one step', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await expect(page.getByText('No images yet')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose images', exact: true })).not.toHaveAttribute('data-compact');
  await expect(page.getByRole('button', { name: 'Choose images' })).toHaveAccessibleDescription(formats);
  const [home, banner] = await pngFiles(page, [phone('Home.png'), { name: 'Banner.png', width: 1200, height: 400, colour: '#E8590C', detail: 40 }]);
  if (!home || !banner) throw new Error('no pictures');
  await chooseFiles(page, 'Choose images', [
    home,
    { name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svgText) },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a picture') },
    banner,
  ]);
  await expect(tiles(page)).toHaveCount(3);
  await expect(tiles(page).first()).toHaveAccessibleName('Home.png, 1290 by 2796 pixels, Not used yet, Fits Generic phone');
  // An SVG is drawn as a PNG and keeps the name it was chosen under.
  await expect(tiles(page).nth(1)).toHaveAccessibleName('logo.svg, 1320 by 1320 pixels, Not used yet');
  await expect(tiles(page).nth(2)).toHaveAccessibleName('Banner.png, 1200 by 400 pixels, Not used yet');
  const search = page.getByRole('searchbox', { name: 'Search images' });
  await search.fill('BAN');
  await expect(tiles(page)).toHaveCount(1);
  await expect(tiles(page).first()).toHaveAccessibleName(/^Banner\.png,/);
  // Case and accents are both ignored.
  await search.fill('hômé');
  await expect(tiles(page)).toHaveCount(1);
  await expect(tiles(page).first()).toHaveAccessibleName(/^Home\.png,/);
  await expect(tiles(page).first().locator('.asset-fit')).toHaveText('Phone');
  await search.fill('nothing like it');
  await expect(tiles(page)).toHaveCount(0);
  await expect(page.getByText('No images match “nothing like it”')).toBeVisible();
  await search.fill('');
  const refused = page.getByRole('region', { name: '1 file was not added' });
  await expect(refused.getByRole('listitem')).toHaveText([`notes.txtThis file is not a PNG, JPEG, WebP, AVIF${onMac ? ', HEIC' : ''} or SVG image. Export it as PNG or JPEG and add it again.`]);
  await expect(page.getByTestId('announcement')).toHaveText('3 images added. 1 file was not added');
  await expect(undo(page)).toHaveAccessibleName('Undo Add images');
  await undo(page).click();
  await expect(tiles(page)).toHaveCount(0);
  await refused.getByRole('button', { name: 'Dismiss' }).click();
  await expect(refused).toBeHidden();
});

test('adds files dropped anywhere in the window to the library, ignoring dropped text and links, and keeps the first name of a repeated file', async () => {
  launched = await launch();
  const { page } = launched;
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await uploadsTab(page).click();
  const top = await page.locator('.top-bar').boundingBox();
  await dropAt(page, { x: (top?.x ?? 0) + 400, y: (top?.y ?? 0) + 20 }, [phone('First.png', '#112233')], { text: 'https://example.invalid/picture.png' });
  await expect(tiles(page)).toHaveCount(1);
  const zone = await page.getByRole('button', { name: 'Choose images' }).boundingBox();
  await dropAt(page, { x: (zone?.x ?? 0) + 20, y: (zone?.y ?? 0) + 20 }, [phone('Again.png', '#112233'), phone('Second.png', '#445566')], { svg: 'drawing.svg' });
  await expect(tiles(page)).toHaveCount(3);
  await expect(tiles(page).first()).toHaveAccessibleName(/^First\.png,/);
  await expect(tiles(page).nth(2)).toHaveAccessibleName(/^drawing\.svg,/);
  await expect(page.getByTestId('announcement')).toHaveText('2 images added. 1 image was already in the project');
  // A drag of text alone changes nothing and raises no error.
  await dropAt(page, { x: (top?.x ?? 0) + 400, y: (top?.y ?? 0) + 20 }, [], { text: 'plain words' });
  await settle(page);
  expect((await project(page)).assets).toHaveLength(3);
  expect(errors).toEqual([]);
  // A dropped link must not take the window away from the editor.
  await expect(uploadsTab(page)).toBeVisible();
});

test('adds only the files of a drop, leaving out folders and text items without listing them as refused', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await drawFiles(page, [phone('Kept.png', '#2244AA')]);
  await page.evaluate(() => {
    // A synthetic item has no file system entry (null), so the folder is faked by name.
    DataTransferItem.prototype.webkitGetAsEntry = function (this: DataTransferItem) {
      return this.kind === 'file' && this.getAsFile()?.name === 'Holiday photos' ? ({ isDirectory: true } as FileSystemEntry) : null;
    };
    const data = new DataTransfer();
    data.items.add(new File([], 'Holiday photos'));
    for (const file of (window as unknown as FilesWindow).testFiles) data.items.add(file);
    data.setData('text/plain', 'some words');
    data.setData('text/uri-list', 'https://example.invalid/picture.png');
    window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  await expect(tiles(page)).toHaveCount(1);
  await expect(tiles(page).first()).toHaveAccessibleName(/^Kept\.png,/);
  await expect(page.getByTestId('announcement')).toHaveText('1 image added');
  await expect(page.getByRole('region', { name: /not added/ })).toHaveCount(0);
});

test('lists the files of a drop as not added when adding them to the project fails, and adds them on a second try', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await (await editorStore(page)).evaluate((store) => {
    const dispatch = store.dispatch;
    let fail = true;
    store.dispatch = (command) => {
      if (fail && command.type === 'addAsset') {
        fail = false;
        throw new Error('the project refused the image');
      }
      dispatch(command);
    };
  });
  const top = await page.locator('.top-bar').boundingBox();
  const at = { x: (top?.x ?? 0) + 400, y: (top?.y ?? 0) + 20 };
  await dropAt(page, at, [phone('Retry.png')]);
  await expect(page.getByRole('region', { name: '1 file was not added' })).toContainText('Retry.png');
  await expect(page.getByTestId('announcement')).toHaveText('1 file was not added');
  expect((await project(page)).assets).toHaveLength(0);
  await dropAt(page, at, [phone('Retry.png')]);
  await expect(tiles(page)).toHaveCount(1);
  await expect(tiles(page).first()).toHaveAccessibleName(/^Retry\.png,/);
});

test('lists chosen files and files dropped on the dropzone as not read when adding them fails', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  const failNextAdd = async () => {
    await (await editorStore(page)).evaluate((store) => {
      const dispatch = store.dispatch;
      store.dispatch = (command) => {
        if (command.type === 'addAsset') {
          store.dispatch = dispatch;
          throw new Error('the project refused the image');
        }
        dispatch(command);
      };
    });
  };
  const refused = page.getByRole('region', { name: '1 file was not added' });
  await failNextAdd();
  await chooseFiles(page, 'Choose images', await pngFiles(page, [phone('Chosen.png')]));
  await expect(refused).toContainText('Chosen.png');
  await expect(refused).toContainText('could not be read');
  await failNextAdd();
  const zone = await page.getByRole('button', { name: 'Choose images', exact: true }).boundingBox();
  if (!zone) throw new Error('no dropzone');
  await dropAt(page, { x: zone.x + zone.width / 2, y: zone.y + zone.height / 2 }, [phone('Dropped.png')]);
  await expect(refused).toContainText('Dropped.png');
  expect((await project(page)).assets).toHaveLength(0);
});

test('shows where a drag will land: the window, a slide or a device, and announces it', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await chooseFiles(page, 'Import screenshots', await pngFiles(page, [phone('Shot.png')]));
  // The import ends after the chooser closes; a drag before the device is on the slide would land on the slide.
  await expect(tiles(page).first()).toHaveAccessibleName(/Used on Slide 1/);
  await expect(page.getByTestId('device-drop')).toHaveCount(0);
  const drag = async (point: { x: number; y: number }) =>
    page.evaluate((at) => {
      const data = new DataTransfer();
      data.items.add(new File(['x'], 'x.png', { type: 'image/png' }));
      const target = document.elementFromPoint(at.x, at.y) ?? document.body;
      target.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, dataTransfer: data }));
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, dataTransfer: data }));
    }, point);
  const frame = await slideFrame(page).boundingBox();
  if (!frame) throw new Error('no slide');
  const overlay = page.getByTestId('drop-overlay');
  await drag({ x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 });
  await expect(overlay).toHaveText('Drop to use as this device’s screenshot');
  await expect(page.getByTestId('device-drop')).toBeVisible();
  await expect(page.getByTestId('announcement')).toHaveText('Drop to use as this device’s screenshot');
  await drag({ x: frame.x + 6, y: frame.y + 6 });
  await expect(overlay).toHaveText('Drop to add as an image on this slide');
  await expect(page.locator('[data-image-drop="true"]')).toHaveCount(1);
  await drag({ x: 200, y: 30 });
  await expect(overlay).toHaveText('Drop to add to the library');
  await page.evaluate(() => {
    window.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: null }));
  });
  await expect(overlay).toBeHidden();
});

test('shows the whole hint of a drag above an open popover, and takes a drop on the popover, which stays open', async () => {
  launched = await launch(['--force-device-scale-factor=1']);
  const { app, page } = launched;
  // At this size the popover reaches into the place of the hint.
  const content = { width: 1084, height: 635 };
  await app.evaluate(({ BrowserWindow }, { width, height }) => {
    const [window] = BrowserWindow.getAllWindows();
    window?.setMinimumSize(1, 1);
    window?.setContentSize(width, height);
  }, content);
  await expect.poll(() => page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))).toEqual(content);
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await page.getByRole('complementary', { name: 'Inspector' }).getByRole('button', { name: /^Fill: / }).click();
  const popover = page.getByRole('dialog', { name: 'Fill' });
  const hex = popover.getByRole('textbox', { name: 'Hex' });
  await hex.focus();
  await popover.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
  const before = await popover.boundingBox();
  if (!before) throw new Error('no popover');
  const over = { x: Math.round(before.x + before.width / 2), y: Math.round(before.y + before.height / 2) };
  const label = page.locator('.drop-overlay-label');
  const unchanged = async (state: string) => {
    expect(await popover.boundingBox(), state).toEqual(before);
    await expect(hex, state).toBeFocused();
  };

  // Twice, as the hint must come back on top after it was gone.
  for (const round of ['first drag', 'second drag']) {
    await page.evaluate((at) => {
      const data = new DataTransfer();
      data.items.add(new File(['x'], 'x.png', { type: 'image/png' }));
      const target = document.elementFromPoint(at.x, at.y) ?? document.body;
      for (const type of ['dragenter', 'dragover']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, dataTransfer: data }));
    }, over);
    await expect(label).toHaveText('Drop to add to the library');
    const hit = await label.evaluate((node) => {
      // The hint lets the pointer through; a hit test finds it only while it does not.
      node.style.pointerEvents = 'auto';
      const box = node.getBoundingClientRect();
      const cover = document.querySelector('.popover')?.getBoundingClientRect();
      const points = [0.1, 0.3, 0.5, 0.7, 0.9].flatMap((x) => [0.2, 0.5, 0.8].map((y) => ({ x: box.left + box.width * x, y: box.top + box.height * y })));
      const shared = points.filter(({ x, y }) => cover && x > cover.left && x < cover.right && y > cover.top && y < cover.bottom).length;
      const hidden = points.filter(({ x, y }) => document.elementFromPoint(x, y) !== node).length;
      node.style.pointerEvents = '';
      return { shared, hidden, inside: box.left >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight };
    });
    expect(hit.shared, 'points of the hint in the place of the popover').toBeGreaterThan(0);
    expect(hit, round).toMatchObject({ hidden: 0, inside: true });
    await unchanged(round);
    await page.evaluate(() => {
      window.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: null }));
    });
    await expect(page.getByTestId('drop-overlay')).toBeHidden();
    await unchanged(`after the ${round}`);
  }

  await dropAt(page, over, [phone('Dropped.png')]);
  await expect.poll(async () => (await project(page)).assets.map((asset) => asset.name)).toEqual(['Dropped.png']);
  await expect(page.getByTestId('drop-overlay')).toBeHidden();
  await unchanged('after the drop');
});

test('keeps the hint of a drag under an open dialog, and takes a drop there', async () => {
  launched = await launch();
  const { page } = launched;
  await drawFiles(page, [phone('Dropped.png')]);
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  const fire = (types: string[]) =>
    dialog.evaluate((node, names) => {
      const data = new DataTransfer();
      for (const file of (window as unknown as FilesWindow).testFiles) data.items.add(file);
      for (const name of names) node.dispatchEvent(new DragEvent(name, { bubbles: true, cancelable: true, dataTransfer: data }));
    }, types);
  await fire(['dragenter', 'dragover']);
  const overlay = page.getByTestId('drop-overlay');
  await expect(overlay).toHaveText('Drop to add to the library');
  await expect(overlay).toBeVisible();
  // The dialog makes the page inert, so a hit test never finds the hint; in the top layer it would be drawn over the dialog.
  expect(await overlay.evaluate((node) => node.matches(':popover-open')), 'the hint is in the top layer').toBe(false);
  await fire(['drop']);
  await expect.poll(async () => (await project(page)).assets).toHaveLength(1);
  await expect(dialog).toBeVisible();
});

test('drops a file on a device as its screenshot and on a slide as an image layer at the drop point, each one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await chooseFiles(page, 'Import screenshots', await pngFiles(page, [phone('Old.png')]));
  await expect.poll(async () => (await layersOf(page)).length).toBe(1);
  const frame = await slideFrame(page).boundingBox();
  if (!frame) throw new Error('no slide');
  await dropAt(page, { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 }, [phone('New.png', '#00AA55')]);
  await expect.poll(async () => (await project(page)).assets.map((asset) => asset.name)).toEqual(['Old.png', 'New.png']);
  const fresh = (await project(page)).assets[1]?.sha256;
  expect(((await layersOf(page))[0] as DeviceLayer).screenshotAsset).toBe(fresh);
  await expect(undo(page)).toHaveAccessibleName('Undo Set screenshot');
  await undo(page).click();
  await expect.poll(async () => (await project(page)).assets.length).toBe(1);

  const design = (await project(page)).sizeGroups[0]?.designSpace ?? { width: 1, height: 1 };
  // Drag events report whole CSS pixels, so the point is one, and the expected place is worked out from it.
  const at = { x: Math.round(frame.x + frame.width * 0.08), y: Math.round(frame.y + frame.height * 0.06) };
  await dropAt(page, at, [{ name: 'Badge.png', width: 300, height: 200, colour: '#FFAA00', detail: 40 }]);
  await expect.poll(async () => (await layersOf(page)).length).toBe(2);
  const image = (await layersOf(page))[1] as ImageLayer;
  expect(image).toMatchObject({ type: 'image', name: 'Badge.png', w: 300, h: 200 });
  // Centred on the drop point, moved only as far as needed to stay on the slide.
  const expected = (fraction: number, size: number, room: number) => Math.max(0, Math.round(fraction * room - size / 2));
  expect(image.x).toBeCloseTo(expected((at.x - frame.x) / frame.width, 300, design.width), -1);
  expect(image.y).toBeCloseTo(expected((at.y - frame.y) / frame.height, 200, design.height), -1);
  await expect(undo(page)).toHaveAccessibleName('Undo Add image');
  await undo(page).click();
  await expect.poll(async () => (await layersOf(page)).length).toBe(1);
  expect((await project(page)).assets).toHaveLength(1);
});

test('takes HEIC pictures from the picker, a drop, a paste and an import of screenshots on macOS, and names each as refused elsewhere', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await expect(page.getByTestId('choose-images')).toHaveAttribute('accept', /\.heic,\.heif/);
  const names = async () => (await project(page)).assets.map((asset) => `${asset.name ?? ''} ${asset.ext} ${String(asset.width)}x${String(asset.height)}`);
  // The files of a drop or a paste, handed to the element there; their names hold what a shell would act on.
  const give = async (kind: 'drop' | 'paste', at: { x: number; y: number }, files: Awaited<ReturnType<typeof heicFile>>[]) =>
    page.evaluate(
      ({ kind, at, files }) => {
        const data = new DataTransfer();
        for (const { name, bytes } of files) data.items.add(new File([new Uint8Array(bytes)], name, { type: 'image/heic' }));
        const target = document.elementFromPoint(at.x, at.y) ?? document.body;
        if (kind === 'paste') {
          document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
          return;
        }
        for (const type of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, dataTransfer: data }));
      },
      { kind, at, files: files.map(({ name, buffer }) => ({ name, bytes: [...buffer] })) },
    );
  const centre = async (target: Locator) => {
    const box = await target.boundingBox();
    if (!box) throw new Error('no box');
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  };
  const refused = page.getByRole('region', { name: /not added/ }).getByRole('listitem');

  await chooseFiles(page, 'Choose images', [await heicFile('orientation-6', 'IMG_0001.HEIC'), await heicFile('orientation-6', 'the same again.png')]);
  if (!onMac) {
    await expect(refused).toHaveText([`IMG_0001.HEIC${noDecoder}`, `the same again.png${noDecoder}`]);
    expect(await names()).toEqual([]);
    return;
  }
  await expect(tiles(page)).toHaveCount(1);
  await expect(tiles(page).first()).toHaveAccessibleName('IMG_0001.HEIC, 80 by 120 pixels, Not used yet');
  await give('drop', await centre(page.getByRole('button', { name: 'Choose images', exact: true })), [await heicFile('quarters', '$(touch owned); `id` & "x".heic')]);
  await expect.poll(names).toEqual(['IMG_0001.HEIC png 80x120', '$(touch owned); `id` & "x".heic png 120x80']);
  await give('paste', { x: 0, y: 0 }, [await heicFile('transparent', 'pasted.heif'), await heicFile('quarters', 'known.heic')]);
  await expect.poll(async () => (await names()).slice(2)).toEqual(['pasted.heif png 120x80']);

  // A slide takes a dropped picture as a layer, and a device as its screenshot.
  await give('drop', await centre(slideFrame(page)), [await heicFile('display-p3', 'on the slide.heic')]);
  await expect.poll(async () => (await layersOf(page)).map((layer) => layer.name)).toEqual(['on the slide.heic']);
  await undo(page).click();
  await expect.poll(async () => (await layersOf(page)).length).toBe(0);
  await chooseFiles(page, 'Import screenshots', [await heicFile('ten-bit', 'shot 1.heic')]);
  await expect.poll(async () => (await layersOf(page)).map((layer) => layer.type)).toEqual(['device']);
  await give('drop', await centre(slideFrame(page)), [await heicFile('sequence', 'on the device.heic')]);
  const screenshotName = async () => {
    const [layer] = await layersOf(page);
    return (await project(page)).assets.find((asset) => layer?.type === 'device' && asset.sha256 === layer.screenshotAsset)?.name;
  };
  await expect.poll(screenshotName).toBe('on the device.heic');
  await expect(refused).toHaveCount(0);
});

test('imports the other files when a HEIC picture among them is refused, and names that one', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  const whole = await heicFile('quarters', 'shot 2.heic');
  const [first, last] = await pngFiles(page, [phone('shot 1.png', '#000001'), phone('shot 3.png', '#000003')]);
  if (!first || !last) throw new Error('no pictures');
  await chooseFiles(page, 'Import screenshots', [last, { ...whole, buffer: whole.buffer.subarray(0, -40) }, first]);
  await expect.poll(async () => (await project(page)).assets.map((asset) => asset.name)).toEqual(['shot 1.png', 'shot 3.png']);
  expect((await project(page)).slides).toHaveLength(2);
  const reason = 'This image could not be read; the file may be damaged or incomplete. Open it in an image editor, export it again as PNG or JPEG, and add it again.';
  await expect(page.getByRole('region', { name: '1 file was not added' }).getByRole('listitem')).toHaveText([`shot 2.heic${reason}`]);
});

test('drags a library image onto a slide and onto a device with the pointer', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await chooseFiles(page, 'Import screenshots', await pngFiles(page, [phone('Shot.png')]));
  await chooseFiles(page, 'Choose images', await pngFiles(page, [{ name: 'Sticker.png', width: 200, height: 200, colour: '#AA00FF', detail: 40 }, phone('Other.png', '#00FFAA')]));
  await expect(tiles(page)).toHaveCount(3);
  const frame = slideFrame(page);
  // A drag aims at the places its two ends have when it starts. The end of an import and a drop that selects a layer both
  // move things for a few frames, so each end must have the same box on two readings that are two frames apart.
  const still = async (target: Locator) => {
    let box = await target.boundingBox();
    await expect
      .poll(async () => {
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const next = await target.boundingBox();
        const same = JSON.stringify(next) === JSON.stringify(box);
        box = next;
        return same;
      })
      .toBe(true);
    if (!box) throw new Error('no box');
    return box;
  };
  const centre = (box: { x: number; y: number; width: number; height: number }) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  const sticker = await still(tiles(page).nth(1));
  const slide = await still(frame);
  await pointerDrag(launched, centre(sticker), { x: slide.x + 8, y: slide.y + 8 });
  await expect.poll(async () => (await layersOf(page)).map((layer) => layer.name)).toEqual(['Generic phone', 'Sticker.png']);
  const third = await still(tiles(page).nth(2));
  await pointerDrag(launched, centre(third), centre(await still(frame)));
  const other = (await project(page)).assets[2]?.sha256;
  await expect.poll(async () => ((await layersOf(page))[0] as DeviceLayer).screenshotAsset).toBe(other);
  await expect(tiles(page).nth(2)).toHaveAccessibleName(/Used on Slide 1/);
});

test('pastes an image into the library, and pastes copied layers when the clipboard holds no image or leaves a text field alone', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  // Sent to the focused element, as the native paste is; resolves to whether the page left the default paste alone.
  const paste = async (pictures: Named[]) => {
    await drawFiles(page, pictures);
    return page.evaluate(() => {
      const data = new DataTransfer();
      const files = (window as unknown as FilesWindow).testFiles;
      for (const file of files) data.items.add(file);
      if (files.length === 0) data.setData('text/plain', 'words');
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data });
      (document.activeElement ?? document.body).dispatchEvent(event);
      return !event.defaultPrevented;
    });
  };
  expect(await paste([phone('image.png', '#123456')])).toBe(false);
  await expect(tiles(page)).toHaveCount(1);
  await expect(undo(page)).toHaveAccessibleName('Undo Add image');

  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await page.keyboard.press('ControlOrMeta+c');
  expect(await paste([])).toBe(false);
  await expect.poll(async () => (await layersOf(page)).length).toBe(2);

  await uploadsTab(page).click();
  await page.getByRole('searchbox', { name: 'Search images' }).focus();
  expect(await paste([phone('other.png', '#654321')])).toBe(true);
  await settle(page);
  expect((await project(page)).assets).toHaveLength(1);
});

test('reaches every image action by keyboard: one tab stop for the grid, arrows inside, Enter, the screenshot button and Delete', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await chooseFiles(page, 'Import screenshots', await pngFiles(page, [phone('A.png')]));
  await chooseFiles(page, 'Choose images', await pngFiles(page, [phone('B.png', '#00FF00'), phone('C.png', '#FF0000')]));
  await expect(tiles(page)).toHaveCount(3);
  await page.getByRole('searchbox', { name: 'Search images' }).focus();
  await page.keyboard.press('Tab');
  await expect(tiles(page).first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(tiles(page).nth(2)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(tiles(page).nth(1)).toBeFocused();
  await expect(tiles(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Add to slide' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(tiles(page).nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await layersOf(page)).map((layer) => layer.name)).toEqual(['Generic phone', 'B.png']);
  await expect(page.getByTestId('announcement')).toHaveText('B.png added to Slide 1');

  const screenshot = page.getByRole('button', { name: 'Use as screenshot' });
  await expect(screenshot).toHaveAttribute('aria-disabled', 'true');
  await expect(screenshot).toHaveAccessibleDescription('Select a device on the slide to use this image as its screenshot.');
  const device = (await layersOf(page))[0];
  await (await editorStore(page)).evaluate((store, id) => {
    store.dispatch({ type: 'select', layerIds: [id] });
  }, device?.id ?? '');
  await tiles(page).nth(2).click();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(screenshot).toBeFocused();
  await page.keyboard.press('Enter');
  const red = (await project(page)).assets[2]?.sha256;
  await expect.poll(async () => ((await layersOf(page))[0] as DeviceLayer).screenshotAsset).toBe(red);
  await expect(page.getByTestId('announcement')).toHaveText('C.png is now the screenshot of the selected device');
  await expect(undo(page)).toHaveAccessibleName('Undo Set screenshot');
});

test('deletes an unused image at once, asks before deleting one in use naming what each slide loses, and undoes either in one step', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await chooseFiles(page, 'Import screenshots', await pngFiles(page, [phone('Used.png'), phone('Vista.png', '#FF00FF')]));
  await chooseFiles(page, 'Choose images', await pngFiles(page, [phone('Spare.png', '#00FF00')]));
  await expect(tiles(page)).toHaveCount(3);
  // The first image is also an image layer on slide 1.
  await tiles(page).first().click();
  await page.getByRole('button', { name: 'Add to slide' }).click();
  await expect.poll(async () => (await layersOf(page)).length).toBe(2);

  await tiles(page).nth(2).click();
  await page.keyboard.press('Delete');
  await expect(tiles(page)).toHaveCount(2);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('announcement')).toHaveText('Spare.png deleted');
  await expect(undo(page)).toHaveAccessibleName('Undo Remove image');
  await undo(page).click();
  await expect(tiles(page)).toHaveCount(3);

  await tiles(page).first().click();
  const remove = page.getByRole('button', { name: 'Delete image' });
  await remove.click();
  const dialog = page.getByRole('dialog', { name: 'Delete “Used.png”?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('listitem')).toHaveText(['Slide 11 image layer and the screenshot of 1 device']);
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(remove).toBeFocused();
  expect((await project(page)).assets).toHaveLength(3);

  await remove.click();
  await dialog.getByRole('button', { name: 'Delete image' }).click();
  await expect(tiles(page)).toHaveCount(2);
  const layers = await layersOf(page);
  expect(layers.map((layer) => layer.type)).toEqual(['device']);
  expect((layers[0] as DeviceLayer).screenshotAsset).toBeNull();
  await undo(page).click();
  await expect(tiles(page)).toHaveCount(3);
  expect(await layersOf(page)).toHaveLength(2);
});

test('gives a key pressed right after an image is deleted, or its question is answered, to the element that takes focus', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await chooseFiles(page, 'Import screenshots', await pngFiles(page, [phone('A.png')]));
  await chooseFiles(page, 'Choose images', await pngFiles(page, [phone('B.png', '#00FF00'), phone('C.png', '#FF0000')]));
  await expect(tiles(page)).toHaveCount(3);
  await tiles(page).nth(1).focus();
  await tiles(page).nth(1).click();
  // No frame of the page runs between the keys.
  await pauseClock(page);
  await page.keyboard.press('Delete');
  await page.keyboard.press('ArrowLeft');
  await expect(tiles(page).first()).toBeFocused();
  await page.clock.runFor(1000);
  await expect(tiles(page).first()).toBeFocused();

  await page.keyboard.press('Delete');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowRight');
  await page.clock.runFor(1000);
  await expect(tiles(page).nth(1)).toBeFocused();

  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await layersOf(page)).map((layer) => layer.name)).toEqual(['Generic phone', 'C.png']);
});

test('gives the focus of a deleted image to the next, the previous, then the dropzone, and never deletes the selected layer', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  const before = await layersOf(page);
  await uploadsTab(page).click();
  await chooseFiles(page, 'Choose images', await pngFiles(page, [phone('A.png'), phone('B.png', '#00FF00'), phone('C.png', '#FF0000')]));
  await expect(tiles(page)).toHaveCount(3);
  const dropzone = page.getByRole('button', { name: 'Choose images' });
  const tile = (name: string) => grid(page).getByRole('option', { name: new RegExp(`^${name}`) });
  await tile('B').click();
  await tile('B').focus();
  await pauseClock(page);
  await page.keyboard.press('Delete');
  await expect(tile('C')).toBeFocused();
  await page.keyboard.press('Delete');
  await expect(tile('A')).toBeFocused();
  await page.keyboard.press('Delete');
  await expect(dropzone).toBeFocused();
  expect(await dropzone.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid');
  for (const key of ['Delete', 'Backspace', 'ArrowLeft']) await page.keyboard.press(key);
  expect(await layersOf(page)).toEqual(before);
  await page.clock.runFor(1000);
  await expect(dropzone).toBeFocused();
});

test('selects the image that takes the place of one deleted by a click on the button', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await chooseFiles(page, 'Choose images', await pngFiles(page, [phone('A.png'), phone('B.png', '#00FF00'), phone('C.png', '#FF0000')]));
  await tiles(page).nth(1).click();
  await page.getByRole('button', { name: 'Delete image' }).click();
  await expect(tiles(page)).toHaveCount(2);
  await expect(tiles(page).nth(1)).toBeFocused();
  await expect(tiles(page).nth(1)).toHaveAttribute('aria-selected', 'true');
});

for (const how of ['the keyboard', 'a click'] as const) test(`deletes the image that has the focus after an undo took away the one chosen by ${how}`, async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await chooseFiles(page, 'Choose images', await pngFiles(page, [phone('A.png'), phone('B.png', '#00FF00')]));
  await expect(tiles(page)).toHaveCount(2);
  await chooseFiles(page, 'Choose images', await pngFiles(page, [phone('C.png', '#FF0000')]));
  await expect(tiles(page)).toHaveCount(3);
  if (how === 'the keyboard') {
    await tiles(page).first().focus();
    await page.keyboard.press('End');
  } else await tiles(page).nth(2).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(tiles(page)).toHaveCount(2);
  await expect(tiles(page).nth(1)).toBeFocused();
  await expect(tiles(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Delete');
  expect((await project(page)).assets.map((asset) => asset.name)).toEqual(['A.png']);
});

test('deletes the focused image, not the chosen one, after a right-click on its tile', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await chooseFiles(page, 'Choose images', await pngFiles(page, [phone('A.png'), phone('B.png', '#00FF00')]));
  await tiles(page).nth(1).click();
  await tiles(page).first().click({ button: 'right' });
  await expect(tiles(page).first()).toBeFocused();
  await expect(tiles(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Delete');
  expect((await project(page)).assets.map((asset) => asset.name)).toEqual(['B.png']);
});

test('moves the focus to the section when the list of refused files goes, and to the dropzone when the last image goes, by its button', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  const before = await layersOf(page);
  await uploadsTab(page).click();
  await chooseFiles(page, 'Choose images', [...(await pngFiles(page, [phone('A.png')])), { name: 'bad.txt', mimeType: 'text/plain', buffer: Buffer.from('not a picture') }]);
  const dropzone = page.getByRole('button', { name: 'Choose images' });
  let choosers = 0;
  page.on('filechooser', () => { choosers += 1; });
  for (const [name, target] of [['Dismiss', page.getByRole('tabpanel', { name: 'Uploads' })], ['Delete image', dropzone]] as const) {
    await page.getByRole('button', { name }).focus();
    await holdKey(page, 'Enter');
    await expect(target).toBeFocused();
    await page.keyboard.press('Delete');
    expect(choosers).toBe(0);
    expect(await layersOf(page)).toEqual(before);
  }
});

test('deletes one image and adds none for one held key, by key, by button and in the question', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await chooseFiles(page, 'Choose images', await pngFiles(page, [phone('A.png'), phone('B.png', '#00FF00'), phone('C.png', '#FF0000'), phone('D.png', '#0000FF')]));
  await expect(tiles(page)).toHaveCount(4);
  await tiles(page).first().click();
  await holdKey(page, 'Delete');
  await expect(tiles(page)).toHaveCount(3);
  const remove = page.getByRole('button', { name: 'Delete image' });
  await remove.focus();
  await holdKey(page, 'Enter');
  await expect(tiles(page)).toHaveCount(2);
  expect(await layersOf(page)).toEqual([]);

  await page.getByRole('button', { name: 'Add to slide' }).click();
  await remove.focus();
  await holdKey(page, 'Enter');
  const dialog = page.getByRole('dialog');
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeFocused();
  await holdKey(page, 'Enter');
  await expect(dialog).toBeHidden();
  await expect(remove).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await holdKey(page, 'Enter');
  await expect(dialog).toBeHidden();
  await expect(tiles(page)).toHaveCount(1);
  await expect(tiles(page).first()).toBeFocused();
  expect(await layersOf(page)).toEqual([]);
});

test('imports screenshots in natural name order, one per slide, adding a device where none is and slides for the rest, in one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('button', { name: 'Add slide' }).click();
  await uploadsTab(page).click();
  const files = await pngFiles(page, [
    { name: 'shot 10.png', width: 2048, height: 2732, colour: '#000010', detail: 40 },
    phone('shot 2.png', '#000002'),
    phone('shot 1.png', '#000001'),
  ]);
  await chooseFiles(page, 'Import screenshots', [...files, { name: 'shot 3.txt', mimeType: 'text/plain', buffer: Buffer.from('not a picture') }]);
  await expect.poll(async () => (await project(page)).slides.length).toBe(3);
  const after = await project(page);
  const byHash = new Map(after.assets.map((asset) => [asset.sha256, asset.name]));
  const shots = after.slides.map((slide) => slide.layers.flatMap((layer) => (layer.type === 'device' ? [`${layer.deviceId} ${byHash.get(layer.screenshotAsset ?? '') ?? ''}`] : [])));
  // The third slide copies the second, whose device stays a phone.
  expect(shots).toEqual([['generic-phone shot 1.png'], ['generic-phone shot 2.png'], ['generic-phone shot 10.png']]);
  expect(after.slides.map((slide) => slide.name)).toEqual(['Slide 1', 'Slide 2', 'Slide 3']);
  await expect(page.getByRole('region', { name: '1 file was not added' })).toContainText('shot 3.txt');
  await expect(undo(page)).toHaveAccessibleName('Undo Import screenshots');
  await undo(page).click();
  await expect.poll(async () => (await project(page)).slides.map((slide) => slide.layers.length)).toEqual([0, 0]);
  expect((await project(page)).assets).toEqual([]);

  // Only refused files: nothing changes, and the refusal is listed.
  await chooseFiles(page, 'Import screenshots', [{ name: 'only.txt', mimeType: 'text/plain', buffer: Buffer.from('not a picture') }]);
  await expect(page.getByTestId('announcement')).toHaveText('No screenshots were imported. 1 file was not added');
  expect((await project(page)).slides.map((slide) => slide.layers.length)).toEqual([0, 0]);
});

test('says once what an import of screenshots did, with the files that were not added', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  const said = await page.evaluateHandle(() => {
    const texts: string[] = [];
    const region = document.querySelector('[data-testid="announcement"]');
    if (region) new MutationObserver(() => { if (region.textContent) texts.push(region.textContent); }).observe(region, { childList: true });
    return texts;
  });
  const text = { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a picture') };
  const placed = '2 screenshots placed on the slides. 1 file was not added';
  await chooseFiles(page, 'Import screenshots', [...(await pngFiles(page, [phone('shot 1.png', '#000001'), phone('shot 2.png', '#000002')])), text]);
  await expect(page.getByTestId('announcement')).toHaveText(placed);
  await chooseFiles(page, 'Import screenshots', [text, { ...text, name: 'more notes.txt' }]);
  const none = 'No screenshots were imported. 2 files were not added';
  await expect(page.getByTestId('announcement')).toHaveText(none);
  expect(await said.jsonValue()).toEqual([placed, none]);
});

test('keeps the size of an image on one line and gives its name two, at one pixel per point with scrollbars that take width', async () => {
  launched = await launch(['--force-device-scale-factor=1', ...(process.platform === 'darwin' ? ['-AppleShowScrollBars', 'Always'] : [])]);
  const { app, page } = launched;
  await uploadsTab(page).click();
  const long = 'Onboarding screen with the weekly plan and the reminders.png';
  // The second one has the most digits that a size within the pixel cap can have.
  await chooseFiles(page, 'Choose images', await pngFiles(page, [phone(long), { name: 'IMG_20260104_101500.png', width: 16384, height: 1000, colour: '#FF8800', detail: 0 }]));
  await expect(tiles(page)).toHaveCount(2);
  for (const [width, height] of [[1100, 700], [1440, 900]] as const) {
    await app.evaluate(({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0]?.setSize(size.width, size.height);
    }, { width, height });
    await settle(page);
    const lines = (selector: string) =>
      page.locator(selector).evaluateAll((nodes) =>
        nodes.map((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return { rows: new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size, cut: node.scrollWidth > node.clientWidth, height: Math.round(node.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(node).lineHeight)) };
        }),
      );
    expect(await lines('.asset-size'), `sizes at ${String(width)}`).toEqual([1, 2].map(() => ({ rows: 1, cut: false, height: 1 })));
    expect((await lines('.asset-name')).map((name) => name.height), `names at ${String(width)}`).toEqual([2, 2]);
  }
  await expect(tiles(page).first()).toHaveAccessibleName(new RegExp(`^${long}, `));
  await expect(tiles(page).first().locator('.asset-name')).toHaveAttribute('title', long);
});

test('fits the section without overflow at the smallest window, in dark and light, with the first row of images and the selected image clear of the actions', async () => {
  launched = await launch();
  const { app, page } = launched;
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1100, 700);
  });
  await uploadsTab(page).click();
  const dropzone = page.getByRole('button', { name: 'Choose images', exact: true });
  await expect(dropzone).not.toHaveAttribute('data-compact');
  await chooseFiles(
    page,
    'Choose images',
    await pngFiles(page, [
      phone('A very long file name that goes on and on and on.png'),
      { name: 'Wide.png', width: 3000, height: 600, colour: '#FF8800', detail: 40 },
      phone('Third.png', '#00AA88'),
      { name: 'Square.png', width: 800, height: 800, colour: '#8800AA', detail: 40 },
      { name: 'Tablet.png', width: 2048, height: 2732, colour: '#AA0000', detail: 40 },
    ]),
  );
  await expect(tiles(page)).toHaveCount(5);
  await tiles(page).first().click();
  // A filled library keeps the dropzone a named, described button, in one compact row.
  await expect(dropzone).toHaveAttribute('data-compact', 'true');
  await expect(dropzone).toHaveAccessibleDescription(formats);
  const top = (selector: string) => page.locator(selector).evaluate((node) => node.getBoundingClientRect().top);
  const actionsTop = await top('.asset-actions');
  for (let i = 0; i < 3; i += 1) {
    const tile = tiles(page).nth(i);
    for (const part of ['.asset-thumb-frame', '.asset-name', '.asset-size']) {
      const bottom = await tile.locator(part).evaluate((node) => node.getBoundingClientRect().bottom);
      expect(bottom, `${part} of image ${String(i + 1)}`).toBeLessThanOrEqual(actionsTop);
    }
  }
  // An image picked further down, by key or by pointer, is scrolled out from under the actions.
  const clear = async (index: number) => {
    const box = await tiles(page).nth(index).evaluate((node) => node.getBoundingClientRect());
    return { top: box.top >= (await top('.section-body')), bottom: box.bottom <= (await top('.asset-actions')) };
  };
  const scrollToTop = () =>
    page.locator('.section-body').evaluate((node) => {
      node.scrollTo(0, 0);
    });
  // Near its top edge, which is in view even where the actions cover the rest of the second row.
  await tiles(page).nth(4).click({ position: { x: 12, y: 8 } });
  await expect(tiles(page).nth(4)).toHaveAttribute('aria-selected', 'true');
  expect(await clear(4), 'image 5 by pointer').toEqual({ top: true, bottom: true });
  await scrollToTop();
  await tiles(page).first().click();
  await page.keyboard.press('ArrowDown');
  await expect(tiles(page).nth(3)).toBeFocused();
  expect(await clear(3), 'image 4 by key').toEqual({ top: true, bottom: true });
  await scrollToTop();
  await tiles(page).first().click();
  // The tile cuts a long name; the action bar shows the selected one in full, which is how the keyboard reads it.
  await expect(page.locator('.asset-actions-name')).toHaveText('Selected: A very long file name that goes on and on and on.png');
  expect(await page.locator('.asset-actions-name').evaluate((node) => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight)).toBe(true);
  const dropzoneBox = await dropzone.boundingBox();
  expect(dropzoneBox?.height).toBeLessThan(70);
  // Shown in full, without a pointer: the formats and size in the compact form, and the device class of each fitting image.
  const cut = (node: Element) => node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight;
  await expect(dropzone.locator('.dropzone-formats')).toBeVisible();
  expect(await dropzone.locator('.dropzone-formats').evaluate(cut)).toBe(false);
  const badges = page.locator('.asset-fit span');
  await expect(badges).toHaveText(['Phone', 'Phone', 'Tablet']);
  expect(await badges.evaluateAll((list) => list.filter((node) => node.scrollWidth > node.clientWidth).length)).toBe(0);
  // A picture taller than its frame is cut there and leaves the name below it readable.
  await expect.poll(() => page.locator('canvas.asset-thumb').evaluateAll((list) => list.filter((node) => (node as HTMLCanvasElement).width > 0).length)).toBeGreaterThanOrEqual(3);
  const readable = await tiles(page).locator('.asset-name').evaluateAll((names) =>
    names.slice(0, 3).map((name) => {
      const box = name.getBoundingClientRect();
      return document.elementFromPoint(box.left + box.width / 2, box.top + 2) === name;
    }),
  );
  expect(readable).toEqual([true, true, true]);
  for (const theme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await settle(page);
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('.uploads *')].filter((node) => {
        const box = node.getBoundingClientRect();
        const panel = document.querySelector('.section-body')?.getBoundingClientRect();
        return panel !== undefined && box.width > 0 && (box.left < panel.left - 0.5 || box.right > panel.right + 0.5);
      }).length,
    );
    expect(overflow, theme).toBe(0);
    const panel = await page.locator('.section-panel').boundingBox();
    expect(panel?.width).toBe(409);
  }
  // A long list of refused files scrolls inside its own box, so the library below stays in view.
  await chooseFiles(
    page,
    'Choose images',
    Array.from({ length: 6 }, (_, index) => ({ name: `notes ${String(index + 1)}.txt`, mimeType: 'text/plain', buffer: Buffer.from('not a picture') })),
  );
  const list = page.getByRole('region', { name: '6 files were not added' }).getByRole('list');
  await expect(list).toBeVisible();
  expect(await list.evaluate((node) => node.scrollHeight > node.clientHeight && node.clientHeight <= 136)).toBe(true);
  const sectionBottom = await page.locator('.section-body').evaluate((node) => node.getBoundingClientRect().bottom);
  expect(await top('.uploads-library')).toBeLessThan(sectionBottom);
});

test.describe('memory with the library open and ten 4K screenshots on ten slides', () => {
  const screens = [
    { name: 'the default screen', area: undefined },
    { name: 'a 1024 by 768 work area', area: '0,0,1024,768' },
    { name: 'a 1024 by 728 work area', area: '0,40,1024,728' },
  ] as const;
  for (const { name, area } of screens) {
    test(`stays under the budget at ${name}`, async () => {
      launched = await launch(
        area === undefined ? [] : ['--force-device-scale-factor=1'],
        undefined,
        area === undefined ? {} : { preload: join(import.meta.dirname, 'work-area.js'), env: { FRAMEQUILT_WORK_AREA: area } },
      );
      const { app, page } = launched;
      await uploadsTab(page).click();
      await drawFiles(
        page,
        Array.from({ length: 10 }, (_, index) => ({ name: `screen ${String(index + 1)}.png`, width: 2160, height: 3840, colour: `hsl(${String(index * 36)}, 70%, 50%)`, detail: 400 })),
      );
      await chooseDrawnFiles(page, 'import-screenshots');
      await expect(page.getByTestId('announcement')).toHaveText('10 screenshots placed on the slides', { timeout: 30_000 });
      await expect(tiles(page)).toHaveCount(10);
      const slides = page.getByRole('listbox', { name: 'Slides' }).getByRole('option');
      await expect(slides).toHaveCount(10);
      // Visiting every slide draws each one, decoding its screenshot.
      await slides.nth(9).focus();
      for (let i = 9; i >= 0; i -= 1) {
        await page.keyboard.press(i === 9 ? 'End' : 'ArrowLeft');
        await expect.poll(async () => Number(await page.locator('canvas.slide-canvas').nth(i).getAttribute('data-renders'))).toBeGreaterThanOrEqual(1);
      }
      await settle(page);
      await expect(page.getByRole('button', { name: /warning/ })).toBeHidden();
      const size = await page.evaluate(() => [window.innerWidth, window.innerHeight]);
      const metrics = () => app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().map((metric) => ({ type: metric.type, megabytes: metric.memory.workingSetSize / 1024 })));
      const total = (list: Awaited<ReturnType<typeof metrics>>) => list.reduce((sum, process) => sum + process.megabytes, 0);
      const peak = total(await metrics());
      const started = Date.now();
      // Decoding leaves freed memory that the browser returns to the system a few seconds later, so the budget applies once the
      // total is under it and no longer falling; the peak right after the last draw is logged beside it.
      let processes = await metrics();
      let previous = peak;
      // The app closes its last decoded picture 300 ms after the last draw, so the first two readings must stand further apart than that.
      await page.waitForTimeout(1000);
      await expect
        .poll(
          async () => {
            previous = total(processes);
            processes = await metrics();
            return total(processes) < perfLimit(600, 'memory') && previous - total(processes) < 2;
          },
          { intervals: [500], timeout: 10_000 },
        )
        .toBe(true);
      const megabytes = total(processes);
      console.log(`uploads memory at ${name} (window ${size.join(' x ')}): peak ${peak.toFixed(0)} MB right after the last draw, settled ${megabytes.toFixed(0)} MB after ${String(Date.now() - started)} ms, over all app processes (${processes.map((process) => `${process.type} ${process.megabytes.toFixed(0)}`).join(', ')}); load average ${loadavg().map((load) => load.toFixed(2)).join(' ')}`);
      expect(megabytes).toBeLessThan(perfLimit(600, 'memory'));
    });
  }
});

test('closes the decoded 4K screenshot of a slide once the drawing has stopped', async () => {
  launched = await launch();
  const { page } = launched;
  await uploadsTab(page).click();
  await drawFiles(page, [{ width: 2160, height: 3840, colour: '#3D5AFE', detail: 40 }]);
  await chooseDrawnFiles(page, 'import-screenshots');
  await expect(page.getByTestId('announcement')).toHaveText(/placed/);
  const store = await editorStore(page);
  const bitmap = await (await assetStore(page)).evaluateHandle((assets, editor) => assets.image(editor.getState().project.assets[0]?.sha256 ?? ''), store);
  // The next draw is the last one, so the picture asked for above has to close after it.
  await store.evaluate((editor) => {
    editor.dispatch({ type: 'addSlide', name: 'Next' });
  });
  // A closed bitmap reports a zero size.
  await expect.poll(() => bitmap.evaluate((held) => held?.width)).toBe(0);
});

test('draws only the tiles near the visible part, so 150 pictures of 1000 by 1000 add under 30 MB with the library open, and End still reaches a tile never drawn', async () => {
  launched = await launch();
  const { app, page } = launched;
  await page.getByRole('tab', { name: 'Layers' }).click();
  await addPictures(page, Array.from({ length: 150 }, (_, index) => ({ width: 1000, height: 1000, colour: `hsl(${String(index * 2.4)}, 70%, 50%)`, detail: 3 })));
  const total = async () => (await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().map((metric) => metric.memory.workingSetSize / 1024))).reduce((sum, megabytes) => sum + megabytes, 0);
  // Decoding leaves freed memory that the browser hands back 10 to 20 s later, so a reading counts once it is under the bound and no longer falling.
  const settled = async (bound: number) => {
    let now = await total();
    let previous = now;
    await expect
      .poll(
        async () => {
          previous = now;
          now = await total();
          return now < bound && previous - now < 2;
        },
        { intervals: [500], timeout: 20_000 },
      )
      .toBe(true);
    return now;
  };
  const closed = await settled(Infinity);
  await uploadsTab(page).click();
  const drawn = page.locator('canvas.asset-thumb');
  await expect.poll(() => drawn.evaluateAll((list) => list.filter((node) => node instanceof HTMLCanvasElement && node.width > 0).length)).toBeGreaterThan(0);
  await settle(page);
  const peak = await total();
  const open = await settled(closed + perfLimit(30, 'memory'));
  const count = await drawn.count();
  console.log(`library of 150 pictures: ${String(count)} tiles drawn; MB over the Layers tab ${(peak - closed).toFixed(0)} at the peak after drawing, ${(open - closed).toFixed(0)} settled (${closed.toFixed(0)} to ${open.toFixed(0)} MB); load average ${loadavg().map((load) => load.toFixed(2)).join(' ')}`);
  expect(count).toBeLessThan(30);
  expect(open - closed).toBeLessThan(perfLimit(30, 'memory'));
  await tiles(page).first().click();
  await page.keyboard.press('End');
  const last = tiles(page).last();
  await expect(last).toBeFocused();
  await expect(last).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => last.locator('canvas.asset-thumb').evaluate((node) => (node instanceof HTMLCanvasElement ? node.width : 0))).toBeGreaterThan(0);
  // The action bar names the image it acts on, whether its tile is in view or scrolled away.
  const named = page.locator('.asset-actions-name');
  const selectedName = `Selected: ${await last.locator('.asset-name').innerText()}`;
  await expect(named).toHaveText(selectedName);
  await page.locator('.section-body').evaluate((node) => {
    node.scrollTop = 0;
  });
  await expect(named).toHaveText(selectedName);
});

test.describe('a capture', () => {
  type Answer = { output?: string; code?: number; errors?: string };
  type Call = { path: string; args: string[]; shell: boolean; env: string[] };
  type ToolsWindow = { captureTools: { calls: Call[]; requests: number; answers: Answer[]; waiting: unknown[]; release: (answer: Answer) => void } };
  const adbName = process.platform === 'win32' ? 'adb.exe' : 'adb';
  let sdk = '';
  test.beforeEach(async () => {
    sdk = await mkdtemp(join(tmpdir(), 'framequilt-sdk-'));
    await mkdir(join(sdk, 'platform-tools'));
    await writeFile(join(sdk, 'platform-tools', adbName), '', { mode: 0o755 });
  });
  test.afterEach(async () => {
    await rm(sdk, { recursive: true, force: true, maxRetries: 5 });
  });

  const launchWithTools = async (args: string[] = []) => {
    launched = await launch(args, undefined, { preload: join(import.meta.dirname, 'capture-tools.js'), env: { ANDROID_HOME: sdk } });
    await uploadsTab(launched.page).click();
    return launched;
  };
  const answerTools = ({ app }: Launched, ...answers: Answer[]) =>
    app.evaluate((_electron, next) => {
      (globalThis as unknown as ToolsWindow).captureTools.answers.push(...next);
    }, answers);
  const releaseTool = ({ app }: Launched, answer: Answer) =>
    app.evaluate((_electron, next) => {
      (globalThis as unknown as ToolsWindow).captureTools.release(next);
    }, answer);
  const calls = ({ app }: Launched) => app.evaluate(() => (globalThis as unknown as ToolsWindow).captureTools.calls);
  const waiting = ({ app }: Launched) => app.evaluate(() => (globalThis as unknown as ToolsWindow).captureTools.waiting.length);
  const screenshot = async (page: Page, colour?: string): Promise<Answer> => {
    const [file] = await pngFiles(page, [phone('any.png', colour)]);
    return { output: file?.buffer.toString('base64') ?? '' };
  };
  const row = (page: Page) => page.getByRole('group', { name: 'Capture from' });
  const fromAndroid = (page: Page) => row(page).getByRole('button', { name: 'Capture from Android device', exact: true });
  const fromSimulator = (page: Page) => row(page).getByRole('button', { name: 'Capture from Simulator', exact: true });
  const announcement = (page: Page) => page.getByTestId('announcement');
  const booted = (count: number): Answer => ({ output: Buffer.from(JSON.stringify({ devices: { iOS: Array.from({ length: count }, () => ({ state: 'Booted' })) } })).toString('base64') });
  const noDevice: Answer = { code: 1, errors: 'adb: no devices/emulators found at /Users/pat' };
  const noDeviceText = 'No Android device is connected. Connect one with USB debugging turned on, or start an emulator, and capture again.';

  test('offers the Simulator on macOS only, and runs no tool before a press', async () => {
    const app = await launchWithTools();
    await expect(row(app.page).getByRole('button')).toHaveText(onMac ? ['Simulator', 'Android device'] : ['Android device']);
    await expect(fromSimulator(app.page)).toHaveCount(onMac ? 1 : 0);
    await settle(app.page);
    expect(await calls(app)).toEqual([]);
  });

  for (const { system, agent, names } of [
    { system: 'macOS', agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', names: ['Capture from Simulator', 'Capture from Android device'] },
    { system: 'Windows', agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', names: ['Capture from Android device'] },
    { system: 'Linux', agent: 'Mozilla/5.0 (X11; Linux x86_64)', names: ['Capture from Android device'] },
  ]) {
    test(`offers ${String(names.length)} of the two captures to a page on ${system}`, async () => {
      const { page } = await launchWithTools();
      await page.addInitScript((value) => {
        Object.defineProperty(navigator, 'userAgent', { get: () => value });
      }, agent);
      await page.reload();
      await uploadsTab(page).click();
      expect(await page.evaluate(() => navigator.userAgent)).toBe(agent);
      const buttons = row(page).getByRole('button');
      await expect(buttons).toHaveCount(names.length);
      for (const [index, name] of names.entries()) await expect(buttons.nth(index)).toHaveAccessibleName(name);
    });
  }

  test('ends a tool that still runs when the app quits', async () => {
    test.skip(process.platform === 'win32', 'A script cannot stand in for a program there');
    const pidFile = join(sdk, 'pid');
    // It ends by itself within a minute, so a test that fails leaves nothing for long.
    await writeFile(join(sdk, 'platform-tools', adbName), `#!/bin/sh\necho $$ > '${pidFile}'\nexec /bin/sleep 60\n`, { mode: 0o755 });
    const app = await launch([], undefined, { env: { ANDROID_HOME: sdk } });
    launched = app;
    await uploadsTab(app.page).click();
    await fromAndroid(app.page).click();
    const readPid = () => readFile(pidFile, 'utf8').then(Number, () => 0);
    await expect.poll(readPid).toBeGreaterThan(0);
    const pid = await readPid();
    const runs = () => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    expect(runs()).toBe(true);
    launched = undefined;
    await close(app);
    await expect.poll(runs).toBe(false);
  });

  test('brings the picture of an Android device into the library as one undo step, and knows the same picture again', async () => {
    const app = await launchWithTools();
    const { page } = app;
    const picture = await screenshot(page);
    await answerTools(app, picture, picture, await screenshot(page, '#00AA55'));
    await fromAndroid(page).click();
    await expect(tiles(page)).toHaveCount(1);
    await expect(announcement(page)).toHaveText('1 image added');
    await expect(undo(page)).toHaveAccessibleName('Undo Add image');
    const [call] = await calls(app);
    expect(call).toMatchObject({ path: join(sdk, 'platform-tools', adbName), args: ['exec-out', 'screencap', '-p'], shell: false });
    await fromAndroid(page).click();
    await expect(announcement(page)).toHaveText('1 image was already in the project');
    await fromAndroid(page).click();
    await expect(tiles(page)).toHaveCount(2);
    expect((await project(page)).assets.map(({ name }) => name)).toEqual(['Android capture.png', 'Android capture.png']);
    await undo(page).click();
    await expect(tiles(page)).toHaveCount(1);
  });

  test('brings the picture of the one booted simulator into the library, and asks for one when several are booted', async () => {
    test.skip(!onMac, 'Only macOS has the Simulator');
    const app = await launchWithTools();
    const { page } = app;
    await answerTools(app, booted(2), booted(1), await screenshot(page));
    await fromSimulator(page).click();
    await expect(row(page)).toContainText('Several simulators are running.');
    await fromSimulator(page).click();
    await expect(tiles(page)).toHaveCount(1);
    await expect(row(page)).not.toContainText('Several simulators');
    expect((await project(page)).assets.map(({ name }) => name)).toEqual(['Simulator capture.png']);
    expect((await calls(app)).map(({ path, shell }) => ({ path, shell }))).toEqual([1, 2, 3].map(() => ({ path: '/usr/bin/xcrun', shell: false })));
  });

  test('is busy while a capture runs, keeps the focus, and starts nothing on a second press or a held key', async () => {
    const app = await launchWithTools();
    const { page } = app;
    await fromAndroid(page).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => waiting(app)).toBe(1);
    await expect(fromAndroid(page)).toHaveAttribute('aria-busy', 'true');
    await expect(fromAndroid(page)).toBeFocused();
    await expect(announcement(page)).toHaveText('Capturing from the Android device');
    await page.keyboard.press('Enter');
    await fromAndroid(page).dispatchEvent('click');
    await page.keyboard.down('Enter');
    await releaseTool(app, await screenshot(page));
    await expect(tiles(page)).toHaveCount(1);
    await expect(fromAndroid(page)).toHaveAttribute('aria-busy', 'false');
    // A key that is still down repeats.
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await settle(page);
    expect(await calls(app)).toHaveLength(1);
    // Main would share one run between two requests, so the page's own guard shows only here.
    expect(await app.app.evaluate(() => (globalThis as unknown as ToolsWindow).captureTools.requests)).toBe(1);
    await expect(fromAndroid(page)).toBeFocused();
  });

  test('shows and says why there is no picture, without the words of the tool, and stays usable', async () => {
    const app = await launchWithTools();
    const { page } = app;
    await answerTools(app, noDevice, { output: Buffer.from('screencap: not found').toString('base64') }, await screenshot(page));
    await fromAndroid(page).click();
    await expect(row(page)).toContainText(noDeviceText);
    await expect(announcement(page)).toHaveText(noDeviceText);
    expect(await page.content()).not.toContain('/Users/pat');
    // Still there after a look at another section.
    await page.getByRole('tab', { name: 'Layers' }).click();
    await uploadsTab(page).click();
    await expect(row(page)).toContainText(noDeviceText);
    await fromAndroid(page).click();
    await expect(row(page)).toContainText('The Android device gave no screenshot.');
    await fromAndroid(page).click();
    await expect(tiles(page)).toHaveCount(1);
    await expect(row(page).locator('.background-note')).toHaveCount(0);
  });

  test('takes no program, argument, path or device from the page', async () => {
    const app = await launchWithTools();
    const tried = await app.page.evaluate(() => {
      const { takeCapture } = (window as unknown as { framequilt: { takeCapture: (request: unknown) => Promise<{ ok: boolean }> } }).framequilt;
      return Promise.all(['/bin/sh', ['android', '-s', 'other'], { source: 'android', path: '/bin/sh' }, null].map(takeCapture));
    });
    expect(tried.map(({ ok }) => ok)).toEqual([false, false, false, false]);
    expect(await calls(app)).toEqual([]);
  });

  const wideBars = onMac ? ['-AppleShowScrollBars', 'Always'] : [];
  const plain = ['--force-device-scale-factor=1', ...wideBars];
  for (const { name, args, size } of [
    { name: '1100 by 668', args: [], size: [1100, 668] },
    { name: '1100 by 668 at scale factor 1', args: plain, size: [1100, 668] },
    { name: '1084 by 655 at scale factor 1', args: plain, size: [1084, 655] },
    { name: '1280 by 873 at scale factor 1', args: plain, size: [1280, 873] },
  ] as const) {
    test(`shows its controls and message whole on a page of ${name}, in dark and light`, async () => {
      const app = await launchWithTools([...args]);
      const { page } = app;
      await app.app.evaluate(({ BrowserWindow }, [width, height]) => {
        const [window] = BrowserWindow.getAllWindows();
        // The frame of a window takes more or less of its least size on each system.
        window?.setMinimumSize(1, 1);
        window?.setContentSize(width, height);
      }, size);
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(size[0]);
      const check = async (state: string) => {
        for (const colorScheme of ['dark', 'light'] as const) {
          await page.emulateMedia({ colorScheme });
          await settle(page);
          const cut = await row(page).evaluate((node) => {
            const body = node.closest('.section-body');
            const edge = (body?.getBoundingClientRect().left ?? 0) + (body?.clientWidth ?? 0);
            return [node, ...node.querySelectorAll<HTMLElement>('button, p, span')]
              .filter((part) => part.getBoundingClientRect().right > edge || (part.scrollWidth > part.clientWidth + 1 && part.clientWidth > 0))
              .map((part) => part.outerHTML);
          });
          expect(cut).toEqual([]);
          await page.screenshot({ path: join(root, 'test-results/capture-shots', `${name.replaceAll(' ', '-')}-${state}-${colorScheme}.png`) });
        }
      };
      await check('idle');
      // The controls share one line.
      const tops = await row(page).locator('button').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top));
      expect(new Set(tops).size).toBe(1);
      await fromAndroid(page).click();
      await expect.poll(() => waiting(app)).toBe(1);
      await check('busy');
      await releaseTool(app, noDevice);
      await expect(row(page)).toContainText(noDeviceText);
      await check('refused');
      await fromAndroid(page).focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(fromAndroid(page)).toBeFocused();
      expect(await fromAndroid(page).evaluate((node) => getComputedStyle(node).outlineStyle)).not.toBe('none');
      await check('focused');
    });
  }
});

test.describe('a watched folder', () => {
  let parent = '';
  let folder = '';
  test.beforeEach(async () => {
    parent = await mkdtemp(join(tmpdir(), 'framequilt-watched-'));
    folder = join(parent, 'Screenshots of the app in every language');
    await mkdir(folder);
  });
  test.afterEach(async () => {
    await rm(parent, { recursive: true, force: true, maxRetries: 5 });
  });

  const row = (page: Page) => page.getByRole('group', { name: 'Watched folder' });
  const watching = 'Watching “Screenshots of the app in every language”';
  const announcement = (page: Page) => page.getByTestId('announcement');
  // Stands in for the system's folder dialog, which a test cannot press; null cancels it.
  const answerDialog = ({ app }: Launched, path: string | null) =>
    app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: chosen === null, filePaths: chosen === null ? [] : [chosen] });
    }, path);
  const startWatching = async (app: Launched) => {
    await uploadsTab(app.page).click();
    await answerDialog(app, folder);
    await row(app.page).getByRole('button', { name: 'Watch a folder' }).click();
    await expect(row(app.page)).toContainText(watching);
  };
  const picture = async (page: Page, colour: string) => {
    const [file] = await pngFiles(page, [phone('any.png', colour)]);
    if (!file) throw new Error('no picture');
    return file.buffer;
  };
  const save = (name: string, bytes: Buffer | string) => writeFile(join(folder, name), bytes);
  // As a tool does that never shows a half-written file.
  const saveByRename = async (name: string, bytes: Buffer) => {
    await writeFile(join(folder, `${name}.part`), bytes);
    await rename(join(folder, `${name}.part`), join(folder, name));
  };
  const names = async (page: Page) => (await project(page)).assets.map((asset) => asset.name);
  type Channel = 'folder:choose' | 'folder:next';
  type HolderWindow = { answerHolder: { hold: (channel: Channel) => void; waiting: (channel: Channel) => number; release: (channel: Channel) => void } };
  const holdAnswers = ({ app }: Launched, channel: Channel) =>
    app.evaluate((_electron, name) => {
      (globalThis as unknown as HolderWindow).answerHolder.hold(name);
    }, channel);
  const answerWaits = ({ app }: Launched, channel: Channel) =>
    expect.poll(() => app.evaluate((_electron, name) => (globalThis as unknown as HolderWindow).answerHolder.waiting(name), channel)).toBe(1);
  const releaseAnswers = ({ app }: Launched, channel: Channel) =>
    app.evaluate((_electron, name) => {
      (globalThis as unknown as HolderWindow).answerHolder.release(name);
    }, channel);
  const launchWithHolder = () => launch([], undefined, { preload: join(import.meta.dirname, 'answer-holder.js') });
  type FileCall = 'realpath' | 'open';
  type SlowWindow = { slowCalls?: Partial<Record<FileCall, { started: boolean; go: () => void }>> };
  // Holds the app's next call of this kind for a path in the test's folder, as a slow disk does.
  const holdCall = ({ app }: Launched, call: FileCall) =>
    app.evaluate((_electron, { name, inside }) => {
      const files = process.getBuiltinModule('node:fs/promises') as unknown as Record<FileCall, (path: unknown, ...rest: unknown[]) => Promise<unknown>>;
      const { syncBuiltinESMExports } = process.getBuiltinModule('node:module');
      const real = files[name];
      const { promise, resolve } = Promise.withResolvers<undefined>();
      const slow = { started: false, go: () => { resolve(undefined); } };
      const all = globalThis as unknown as SlowWindow;
      all.slowCalls = { ...all.slowCalls, [name]: slow };
      files[name] = async (path, ...rest) => {
        if (!String(path).includes(inside)) return real(path, ...rest);
        files[name] = real;
        syncBuiltinESMExports();
        slow.started = true;
        await promise;
        return real(path, ...rest);
      };
      syncBuiltinESMExports();
    }, { name: call, inside: basename(parent) });
  const callWaits = ({ app }: Launched, call: FileCall) =>
    expect.poll(() => app.evaluate((_electron, name) => (globalThis as unknown as SlowWindow).slowCalls?.[name]?.started, call)).toBe(true);
  const releaseCall = ({ app }: Launched, call: FileCall) =>
    app.evaluate((_electron, name) => {
      (globalThis as unknown as SlowWindow).slowCalls?.[name]?.go();
    }, call);
  const stopWatching = (page: Page) => row(page).getByRole('button', { name: 'Stop watching' }).click();
  const expectNoWatch = async (page: Page) => {
    expect(await page.evaluate(() => (window as unknown as Bridge).framequilt.nextFolderFile())).toEqual({ ok: true, value: { folder: null, file: null } });
    await settle(page);
    await expect(row(page).getByRole('button')).toHaveText(['Watch a folder']);
    await expect(row(page)).not.toContainText('Watching');
  };

  test('brings in new pictures by themselves, leaves the older files, and skips other files without a word', async () => {
    launched = await launch();
    const { page } = launched;
    await save('Before.png', await picture(page, '#112233'));
    await startWatching(launched);
    await expect(announcement(page)).toHaveText(watching);
    await save('notes.txt', 'not a picture');
    await save('Home.png', await picture(page, '#3D5AFE'));
    await expect(tiles(page)).toHaveCount(1);
    await expect(announcement(page)).toHaveText('Home.png added');
    // From another section too.
    await page.getByRole('tab', { name: 'Layers' }).click();
    await saveByRename('Second.png', await picture(page, '#E8590C'));
    await expect.poll(() => names(page)).toEqual(['Home.png', 'Second.png']);
    await uploadsTab(page).click();
    await expect(page.getByRole('region', { name: /not added/ })).toHaveCount(0);
    await expect(undo(page)).toHaveAccessibleName('Undo Add from folder');
  });

  test('puts a changed picture in the devices that show it as one undo step, and undo brings the old one back', async () => {
    launched = await launch();
    const { page } = launched;
    await startWatching(launched);
    await save('Home.png', await picture(page, '#3D5AFE'));
    await expect(tiles(page)).toHaveCount(1);
    const [old] = (await project(page)).assets;
    if (!old) throw new Error('no picture');
    await (await editorStore(page)).evaluate((store, asset) => {
      store.dispatch({ type: 'importScreenshots', screenshots: [{ asset, deviceId: 'generic-phone' }], slideNames: [] });
    }, old);
    const shown = async () => (await layersOf(page)).map((layer) => (layer.type === 'device' ? layer.screenshotAsset : null));
    expect(await shown()).toEqual([old.sha256]);
    const drawn = () => page.locator('canvas.slide-canvas').first().getAttribute('data-renders');
    const before = Number(await drawn());
    await saveByRename('Home.png', await picture(page, '#00AA55'));
    await expect(page.getByTestId('notice')).toHaveText('Home.png updated');
    await expect(announcement(page)).toHaveText('Home.png updated');
    const fresh = (await project(page)).assets[1]?.sha256;
    expect(fresh).not.toBe(old.sha256);
    expect(await shown()).toEqual([fresh]);
    await expect.poll(async () => Number(await drawn())).toBeGreaterThan(before);
    await expect(undo(page)).toHaveAccessibleName('Undo Refresh image');
    await undo(page).click();
    expect(await shown()).toEqual([old.sha256]);
    await expect(undo(page)).toHaveAccessibleName('Undo Import screenshots');
  });

  test('lists a damaged picture once, and takes it when it is written again', async () => {
    launched = await launch();
    const { page } = launched;
    await startWatching(launched);
    const whole = await picture(page, '#3D5AFE');
    const good = await picture(page, '#E8590C');
    await save('Broken.png', whole.subarray(0, 200));
    const refused = page.getByRole('region', { name: '1 file was not added' });
    await expect(refused).toContainText('Broken.png');
    await expect(announcement(page)).toHaveText('Broken.png was not added');
    await refused.getByRole('button', { name: 'Dismiss' }).click();
    await save('Good.png', good);
    await expect(tiles(page)).toHaveCount(1);
    await expect(page.getByRole('region', { name: /not added/ })).toHaveCount(0);
    await save('Broken.png', whole);
    await expect.poll(() => names(page)).toEqual(['Good.png', 'Broken.png']);
  });

  test('names a picture over the size limit with the reason', async () => {
    launched = await launch();
    const { page } = launched;
    await startWatching(launched);
    await save('Huge.png', await picture(page, '#3D5AFE'));
    await truncate(join(folder, 'Huge.png'), 50 * 1024 * 1024 + 1);
    const refused = page.getByRole('region', { name: '1 file was not added' });
    await expect(refused.getByRole('listitem')).toHaveText(['Huge.pngThis file is larger than 50 MB. Save it smaller and add it again.']);
    await expect(tiles(page)).toHaveCount(0);
  });

  test('leaves out a picture that the page still reads when the watch is stopped', async () => {
    launched = await launch();
    const { page } = launched;
    const [home, chosen] = await pngFiles(page, [phone('Home.png'), phone('Chosen.png', '#E8590C')]);
    if (!home || !chosen) throw new Error('no picture');
    await startWatching(launched);
    type ReadWindow = { testRead: { started: boolean; go: () => void } };
    await page.evaluate(() => {
      const read = Object.getOwnPropertyDescriptor(Blob.prototype, 'arrayBuffer')?.value as (this: Blob) => Promise<ArrayBuffer>;
      const { promise, resolve } = Promise.withResolvers<undefined>();
      const held = { started: false, go: () => { resolve(undefined); } };
      (window as unknown as ReadWindow).testRead = held;
      Blob.prototype.arrayBuffer = async function () {
        held.started = true;
        await promise;
        return read.call(this);
      };
    });
    await save('Home.png', home.buffer);
    await expect.poll(() => page.evaluate(() => (window as unknown as ReadWindow).testRead.started)).toBe(true);
    await stopWatching(page);
    await page.evaluate(() => {
      (window as unknown as ReadWindow).testRead.go();
    });
    // Files are read one after the other, so the late one is settled once this one is in.
    await chooseFiles(page, 'Choose images', [chosen]);
    await expect.poll(() => names(page)).toEqual(['Chosen.png']);
    await expectNoWatch(page);
  });

  test('stays stopped when a file or the next folder was on its way to the page', async () => {
    launched = await launchWithHolder();
    const { page } = launched;
    const home = await picture(page, '#3D5AFE');
    await startWatching(launched);
    await holdAnswers(launched, 'folder:next');
    await save('Home.png', home);
    await answerWaits(launched, 'folder:next');
    await stopWatching(page);
    await releaseAnswers(launched, 'folder:next');
    await expectNoWatch(page);
    expect(await names(page)).toEqual([]);

    await startWatching(launched);
    await holdAnswers(launched, 'folder:choose');
    await row(page).getByRole('button', { name: 'Watch another folder' }).click();
    await answerWaits(launched, 'folder:choose');
    await stopWatching(page);
    await releaseAnswers(launched, 'folder:choose');
    await expectNoWatch(page);
  });

  test('takes another choice while a slow folder still opens, and watches that one', async () => {
    launched = await launch();
    const { page } = launched;
    await uploadsTab(page).click();
    const other = join(parent, 'Second');
    await mkdir(other);
    await holdCall(launched, 'realpath');
    const choose = row(page).getByRole('button', { name: 'Watch a folder' });
    await answerDialog(launched, folder);
    await choose.click();
    await callWaits(launched, 'realpath');
    // A cancelled dialog does not claim that the slow folder is watched already.
    await answerDialog(launched, null);
    await choose.click();
    await settle(page);
    await expect(row(page)).not.toContainText('Watching');
    await answerDialog(launched, other);
    await choose.click();
    await expect(row(page)).toContainText('Watching “Second”');
    await releaseCall(launched, 'realpath');
    const picked = await page.evaluate(() => (window as unknown as Bridge).framequilt.nextFolderFile());
    expect(picked).toMatchObject({ ok: true, value: { folder: { name: 'Second', state: 'watching' } } });
    await settle(page);
    await expect(row(page)).toContainText('Watching “Second”');
  });

  test('watches the folder of a dialog that is answered after the watch before it was stopped', async () => {
    launched = await launch();
    const { app, page } = launched;
    await startWatching(launched);
    const other = join(parent, 'Second');
    await mkdir(other);
    type DialogWindow = { answerLate: () => void };
    await app.evaluate(({ dialog }, path) => {
      const { promise, resolve } = Promise.withResolvers<Electron.OpenDialogReturnValue>();
      dialog.showOpenDialog = () => promise;
      (globalThis as unknown as DialogWindow).answerLate = () => { resolve({ canceled: false, filePaths: [path] }); };
    }, other);
    await row(page).getByRole('button', { name: 'Watch another folder' }).click();
    await stopWatching(page);
    await expectNoWatch(page);
    await app.evaluate(() => {
      (globalThis as unknown as DialogWindow).answerLate();
    });
    await expect(row(page)).toContainText('Watching “Second”');
  });

  test('keeps saying that a folder is gone when the answer to its choice comes after its end', async () => {
    launched = await launchWithHolder();
    const { page } = launched;
    await uploadsTab(page).click();
    await answerDialog(launched, folder);
    await holdAnswers(launched, 'folder:choose');
    await row(page).getByRole('button', { name: 'Watch a folder' }).click();
    await answerWaits(launched, 'folder:choose');
    await rm(folder, { recursive: true });
    await expect(row(page)).toContainText('no longer watched');
    await releaseAnswers(launched, 'folder:choose');
    // This call goes out after the late answer, so it comes back after it too.
    await page.evaluate(() => (window as unknown as Bridge).framequilt.nextFolderFile());
    await settle(page);
    await expect(row(page)).toContainText('no longer watched');
    await expect(row(page)).not.toContainText('Watching');
  });

  type InFlight = { name: string; choose: string; then?: 'stop' | 'choose another'; state?: 'watching' | 'gone' | 'too-many'; text: string };
  const first = 'Screenshots of the app in every language';
  const inFlight: InFlight[] = [
    { name: 'the next folder opens', choose: 'Second', state: 'watching', text: 'Watching “Second”' },
    { name: 'the next folder is gone', choose: 'Missing', state: 'gone', text: '“Missing” was moved' },
    { name: 'the next folder has too many files', choose: 'Full', state: 'too-many', text: '“Full” holds too many files' },
    { name: 'the same folder is chosen again', choose: first, state: 'watching', text: `Watching “${first}”` },
    { name: 'the watch is stopped while the next folder opens', choose: 'Second', then: 'stop', text: 'Watch a folder' },
    { name: 'a third folder is chosen while the next one opens', choose: 'Second', then: 'choose another', state: 'watching', text: 'Watching “Third”' },
  ];
  for (const { name, choose, then, state, text } of inFlight) {
    test(`shows what the app watches when a file was on its way and ${name}`, async () => {
      launched = await launchWithHolder();
      const { page } = launched;
      for (const other of ['Second', 'Third', 'Full']) await mkdir(join(parent, other));
      if (choose === 'Full') for (let index = 0; index <= 5000; index += 1) await writeFile(join(parent, 'Full', `${String(index)}.txt`), '');
      const home = await picture(page, '#3D5AFE');
      await startWatching(launched);
      await holdCall(launched, 'open');
      await holdAnswers(launched, 'folder:next');
      await saveByRename('Home.png', home);
      await callWaits(launched, 'open');

      const another = row(page).getByRole('button', { name: 'Watch another folder' });
      await holdCall(launched, 'realpath');
      await answerDialog(launched, join(parent, choose));
      await another.click();
      await callWaits(launched, 'realpath');
      if (then === 'stop') await stopWatching(page);
      if (then === 'choose another') {
        await answerDialog(launched, join(parent, 'Third'));
        await another.click();
        await expect(row(page)).toContainText(text);
      }
      // The page gets the answer about the file before the next folder is open.
      await releaseCall(launched, 'open');
      await answerWaits(launched, 'folder:next');
      await releaseAnswers(launched, 'folder:next');
      await settle(page);
      await releaseCall(launched, 'realpath');

      await expect(row(page)).toContainText(text);
      const seen = await page.evaluate(() => (window as unknown as Bridge).framequilt.nextFolderFile());
      expect(seen).toMatchObject({ ok: true, value: { folder: state ? { state } : null, file: null } });
      await settle(page);
      await expect(row(page)).toContainText(text);
      await expect(row(page).getByText('Watching “')).toHaveCount(state === 'watching' ? 1 : 0);
      if (state) await expect(announcement(page)).toContainText(text);
      expect(await names(page)).toEqual([]);
    });
  }

  test('says the name before the buttons that act on it, and the end of a watch before the next choice', async () => {
    launched = await launch();
    const { page } = launched;
    await startWatching(launched);
    await expect(row(page)).toMatchAriaSnapshot(`
      - group "Watched folder":
        - text: Watching “Screenshots of the app in every language”
        - button "Watch another folder"
        - button "Refresh now"
        - button "Stop watching"
    `);
    // The focus is on a button that goes with the watch.
    await row(page).getByRole('button', { name: 'Refresh now' }).focus();
    await rm(folder, { recursive: true });
    await expect(row(page)).toMatchAriaSnapshot(`
      - group "Watched folder":
        - paragraph: /no longer watched/
        - button "Watch a folder"
        - paragraph: Brings in new and changed pictures.
    `);
    await expect(page.getByRole('tabpanel', { name: 'Uploads' })).toBeFocused();
  });

  test('opens no folder dialog when the key that stopped the watch is held down', async () => {
    launched = await launch();
    const { app, page } = launched;
    await startWatching(launched);
    await app.evaluate(({ dialog }) => {
      const count = globalThis as unknown as { dialogs: number };
      count.dialogs = 0;
      dialog.showOpenDialog = () => {
        count.dialogs += 1;
        return Promise.resolve({ canceled: true, filePaths: [] });
      };
    });
    await row(page).getByRole('button', { name: 'Stop watching' }).focus();
    await holdKey(page, 'Enter');
    await expectNoWatch(page);
    expect(await app.evaluate(() => (globalThis as unknown as { dialogs: number }).dialogs)).toBe(0);
  });

  test('lets the folder go when the app quits', async () => {
    launched = await launch();
    const { app } = launched;
    const note = join(parent, 'closed');
    await app.evaluate((_electron, path) => {
      const { watch, writeFileSync } = process.getBuiltinModule('node:fs');
      const probe = watch(process.cwd());
      const kind = Object.getPrototypeOf(probe) as { close: () => void };
      probe.close();
      const { close: closeWatch } = kind;
      kind.close = function () {
        writeFileSync(path, 'closed');
        closeWatch.call(this);
      };
    }, note);
    await startWatching(launched);
    const closing = launched;
    launched = undefined;
    await close(closing);
    expect(await readFile(note, 'utf8')).toBe('closed');
  });

  test('is used by keyboard: keeps the focus on its controls, says when nothing is new, and ends on Stop watching', async () => {
    launched = await launch();
    const { page } = launched;
    await uploadsTab(page).click();
    const choose = row(page).getByRole('button', { name: 'Watch a folder' });
    await expect(choose).toHaveAccessibleDescription('Brings in new and changed pictures.');
    await answerDialog(launched, null);
    await choose.focus();
    await page.keyboard.press('Enter');
    await settle(page);
    await expect(choose).toBeFocused();
    await answerDialog(launched, folder);
    await page.keyboard.press('Enter');
    await expect(row(page)).toContainText(watching);
    await expect(row(page).getByRole('button', { name: 'Watch another folder' })).toBeFocused();
    await page.keyboard.press('Tab');
    const refresh = row(page).getByRole('button', { name: 'Refresh now' });
    await expect(refresh).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(announcement(page)).toHaveText('Nothing new in “Screenshots of the app in every language”');
    await expect(refresh).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(row(page).getByRole('button', { name: 'Stop watching' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(choose).toBeFocused();
    await expect(announcement(page)).toHaveText('Stopped watching “Screenshots of the app in every language”');
    // The app itself has let the folder go, not only the panel.
    expect(await page.evaluate(() => (window as unknown as Bridge).framequilt.nextFolderFile())).toEqual({ ok: true, value: { folder: null, file: null } });
    await save('Late.png', await picture(page, '#3D5AFE'));
    // A second watch looks at the folder after the write, so a file the first one still took would be in by the time its own comes.
    await answerDialog(launched, folder);
    await choose.click();
    await expect(row(page)).toContainText(watching);
    await save('Next.png', await picture(page, '#E8590C'));
    await expect.poll(() => names(page)).toEqual(['Next.png']);
  });

  test('says that the watch has ended when the folder is removed, and watches the next folder that is chosen', async () => {
    launched = await launch();
    const { page } = launched;
    await startWatching(launched);
    await rm(folder, { recursive: true });
    const gone = '“Screenshots of the app in every language” was moved, renamed or deleted, or cannot be read any more, so it is no longer watched.';
    await expect(row(page)).toContainText(gone);
    await expect(announcement(page)).toHaveText(gone);
    await expect(row(page).getByRole('button')).toHaveCount(1);
    await mkdir(folder);
    await row(page).getByRole('button', { name: 'Watch a folder' }).click();
    await expect(row(page)).toContainText(watching);
    await expect(row(page)).not.toContainText(gone);
    await save('Home.png', await picture(page, '#3D5AFE'));
    await expect(tiles(page)).toHaveCount(1);
  });

  test('gives the page no path', async () => {
    launched = await launch();
    const { page } = launched;
    await startWatching(launched);
    await save('Home.png', await picture(page, '#3D5AFE'));
    await expect(tiles(page)).toHaveCount(1);
    const seen = await page.evaluate(() => (window as unknown as Bridge).framequilt.nextFolderFile());
    expect(JSON.stringify([seen, await project(page), await page.content()])).not.toContain('framequilt-watched-');
    // What a page that was taken over could try. The dialog is cancelled, so only the path in the call could move the watch.
    await answerDialog(launched, null);
    const tried = await page.evaluate((path) => {
      const { chooseFolder, nextFolderFile } = (window as unknown as { framequilt: Record<'chooseFolder' | 'nextFolderFile', (path: string) => Promise<unknown>> }).framequilt;
      return Promise.all([chooseFolder(path), nextFolderFile(path)]);
    }, parent);
    expect(tried).toEqual([
      { ok: true, value: null },
      { ok: true, value: { folder: { id: 1, name: 'Screenshots of the app in every language', state: 'watching' }, file: null } },
    ]);
    await expect(row(page)).toContainText(watching);
  });

  const wideBars = process.platform === 'darwin' ? ['-AppleShowScrollBars', 'Always'] : [];
  const plain = ['--force-device-scale-factor=1', ...wideBars];
  // Page sizes that windows get on the three systems.
  for (const { name, args, size } of [
    { name: '1100 by 668', args: [], size: [1100, 668] },
    { name: '1100 by 668 at scale factor 1', args: plain, size: [1100, 668] },
    { name: '1084 by 655 at scale factor 1', args: plain, size: [1084, 655] },
    { name: '1280 by 873 at scale factor 1', args: plain, size: [1280, 873] },
  ] as const) {
    test(`shows the row whole on a page of ${name}`, async () => {
      launched = await launch([...args]);
      const { app, page } = launched;
      await app.evaluate(({ BrowserWindow }, [width, height]) => {
        const [window] = BrowserWindow.getAllWindows();
        // The frame of a window takes more or less of its least size on each system.
        window?.setMinimumSize(1, 1);
        window?.setContentSize(width, height);
      }, size);
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(size[0]);
      await uploadsTab(page).click();
      const whole = async () => {
        await settle(page);
        const cut = await row(page).evaluate((node) => {
          const body = node.closest('.section-body');
          const edge = (body?.getBoundingClientRect().left ?? 0) + (body?.clientWidth ?? 0);
          return [node, ...node.querySelectorAll<HTMLElement>('button, p, span, div')]
            .filter((part) => part.getBoundingClientRect().right > edge || (part.scrollWidth > part.clientWidth + 1 && part.clientWidth > 0 && !part.matches('.watched-folder-name')))
            .map((part) => part.outerHTML);
        });
        expect(cut).toEqual([]);
      };
      const shoot = (state: string) => page.screenshot({ path: join(root, 'test-results/watched-folder-shots', `${name.replaceAll(' ', '-')}-${state}.png`) });
      await whole();
      await shoot('idle');
      await startWatching(launched);
      await addPictures(page, Array.from({ length: 12 }, (_, index) => ({ width: 200, height: 400, colour: `hsl(${String(index * 30)}, 70%, 50%)`, detail: 0 })));
      await expect(tiles(page)).toHaveCount(12);
      await whole();
      await shoot('watching');
      // The name is cut to fit and kept whole beside the pointer.
      await expect(row(page).getByTitle('Screenshots of the app in every language')).toBeVisible();
      await rm(folder, { recursive: true });
      await expect(row(page)).toContainText('no longer watched');
      await whole();
      await shoot('ended');
    });
  }
});
