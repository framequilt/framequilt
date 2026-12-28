import { readFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { DeviceLayer, ImageLayer, Project } from '../../src/shared/model/types';
import { pauseClock } from './clock';
import { holdKey } from './keys';
import { close, editorStore, launch, type Launched } from './launch';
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
  const reason = onMac ? 'This image could not be read; the file may be damaged or incomplete. Open it in an image editor, export it again as PNG or JPEG, and add it again.' : noDecoder;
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
  await expect(page.getByTestId('announcement')).toHaveText('No screenshots were imported.');
  expect((await project(page)).slides.map((slide) => slide.layers.length)).toEqual([0, 0]);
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
