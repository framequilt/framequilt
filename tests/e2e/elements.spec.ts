import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { BadgeLayer, ElementLayer, Layer, Project, ShapeLayer } from '../../src/shared/model/types';
import { pauseClock } from './clock';
import { holdKey } from './keys';
import { close, editorStore, launch, type Launched, type LaunchOptions } from './launch';
import { expectPicture, settle, zoomSettled } from './settle';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

const project = async (page: Page): Promise<Project> => (await editorStore(page)).evaluate((store) => store.getState().project);
const layers = async (page: Page): Promise<Layer[]> => (await project(page)).slides[0]?.layers ?? [];
const last = async <T extends Layer['type']>(page: Page, type: T): Promise<Extract<Layer, { type: T }>> => {
  const layer = (await layers(page)).at(-1);
  if (layer?.type !== type) throw new Error(`the top layer is no ${type}`);
  return layer as Extract<Layer, { type: T }>;
};
const panel = (page: Page) => page.getByRole('tabpanel', { name: 'Elements' });
const button = (page: Page, name: string | RegExp) => panel(page).getByRole('button', { name, exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const field = (page: Page, name: string) => panel(page).getByRole('spinbutton', { name, exact: true });
const search = (page: Page) => panel(page).getByRole('searchbox', { name: 'Search objects' });
const count = (page: Page) => panel(page).getByRole('status').first();
const stickers = (page: Page) => panel(page).getByRole('list', { name: 'My elements' });
const sticker = (page: Page, name: string | RegExp) => stickers(page).getByRole('button', { name, exact: true });
const stickerNames = (page: Page) => stickers(page).locator('.model-name');
const announcement = (page: Page) => page.getByTestId('announcement');
const undo = (page: Page) => page.getByRole('button', { name: /^Undo/ });
const redo = (page: Page) => page.getByRole('button', { name: /^Redo/ });

const open = async (page: Page, name: 'Badges' | 'Shapes' | 'Objects' | 'Stickers'): Promise<void> => {
  await tab(page, 'Elements').click();
  await tab(page, name).click();
  // A picture compared later must not be the scaled copy that stands in while the window finds its size.
  await zoomSettled(page);
};

const picture = (page: Page, slide = 0): Promise<string> =>
  page.locator('canvas.slide-canvas').nth(slide).evaluate((node) => (node as HTMLCanvasElement).toDataURL());

/** Runs the action and checks that the slide's picture changes and that one undo, then one redo, takes the project back and forth. */
const oneStep = async (page: Page, act: () => Promise<void>): Promise<void> => {
  await zoomSettled(page);
  const [before, shown] = [await project(page), await picture(page)];
  await act();
  const after = await project(page);
  expect(after).not.toEqual(before);
  await expect.poll(() => picture(page)).not.toBe(shown);
  await undo(page).click();
  expect(await project(page)).toEqual(before);
  await expectPicture(() => picture(page), shown, 'the undo brings back the slide picture from before the step');
  await redo(page).click();
  expect(await project(page)).toEqual(after);
};

const type = async (page: Page, name: string, value: string): Promise<void> => {
  await field(page, name).fill(value);
  await field(page, name).press('Enter');
};
const pickColour = async (page: Page, name: string, hex: string): Promise<void> => {
  await button(page, new RegExp(`^${name}: `)).click();
  await page.getByRole('dialog').getByRole('textbox').fill(hex);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
};

test('moves between the tabs with the keys and keeps the tab while another section is open', async () => {
  launched = await launch();
  const { page } = launched;
  await tab(page, 'Elements').click();
  const tabs = page.getByRole('tablist', { name: 'Kinds of elements' });
  await expect(tabs.getByRole('tab', { selected: true })).toHaveText('Shapes');
  await expect(tabs.locator('[tabindex="0"]')).toHaveCount(1);
  await tab(page, 'Shapes').focus();
  for (const [key, name] of [['ArrowRight', 'Objects'], ['ArrowRight', 'Stickers'], ['ArrowRight', 'Badges'], ['ArrowLeft', 'Stickers'], ['Home', 'Badges'], ['End', 'Stickers']] as const) {
    await page.keyboard.press(key);
    await expect(tab(page, name)).toBeFocused();
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel', { name, exact: true })).toBeVisible();
  }
  await expect(panel(page)).toContainText('Your own elements will be here. There are none yet.');
  await tab(page, 'Text').click();
  await tab(page, 'Elements').click();
  await expect(tab(page, 'Stickers')).toHaveAttribute('aria-selected', 'true');
});

const shapes: [name: string, look: Partial<ShapeLayer>][] = [
  ['Rectangle', { kind: 'rect', fill: '#3D5AFE' }],
  ['Rounded', { kind: 'rect', cornerRadius: 106 }],
  ['Ellipse', { kind: 'ellipse', w: 528, h: 528 }],
  ['Pill', { kind: 'rect', cornerRadius: 100_000 }],
  ['Star', { kind: 'star' }],
  ['Arrow', { kind: 'arrow' }],
  ['Blob', { kind: 'blob' }],
  ['Ring', { kind: 'ring' }],
  ['Line', { kind: 'line', stroke: { colour: '#3D5AFE', width: 24 } }],
  ['Burst', { kind: 'burst' }],
];
const badges: [name: string, badgeType: string][] = [
  ['Rating', 'rating'],
  ['Rank', 'rank'],
  ['Award', 'award'],
  ['Downloads', 'downloads'],
  ['Review quote', 'review'],
  ['Editors’ choice', 'editors-choice'],
  ['New', 'new'],
  ['Price', 'price'],
];

for (const { section, added } of [
  { section: 'Shapes', added: shapes },
  { section: 'Badges', added: badges.map(([name, badgeType]): [string, Partial<BadgeLayer>] => [name, { badgeType, variant: 'filled' }]) },
] as const) {
  test(`adds each of the ${section.toLowerCase()} by pointer and key, each as one step, says so and leaves the focus on its tile`, async () => {
    launched = await launch();
    const { page } = launched;
    await open(page, section);
    for (const [index, [name, look]] of added.entries()) {
      await oneStep(page, async () => {
        if (index % 2 === 0) await button(page, name).click();
        else await button(page, name).press('Enter');
        await expect(button(page, name)).toBeFocused();
        await expect(announcement(page)).toHaveText(`${name} added to the slide.`);
      });
      const layer = (await layers(page)).at(-1);
      expect(layer).toMatchObject({ name, ...look });
      expect((await (await editorStore(page)).evaluate((store) => store.getState().selection))).toEqual([layer?.id]);
      // An empty slide again, so the next one is seen on its own.
      await undo(page).click();
      expect(await layers(page)).toEqual([]);
    }
  });
}

test('changes the fill, the stroke and the values of each kind of shape', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Shapes');
  const numbers: [shape: string, name: string, typed: string, expected: Partial<ShapeLayer>][] = [
    ['Rectangle', 'Corner radius', '80', { cornerRadius: 80 }],
    ['Arrow', 'Arrow head', '60', { arrowHead: 0.6 }],
    ['Ring', 'Ring thickness', '50', { ringThickness: 0.5 }],
    ['Burst', 'Burst points', '12', { burstPoints: 12 }],
    ['Burst', 'Notch depth', '30', { burstDepth: 0.3 }],
    ['Star', 'Star points', '8', { starPoints: 8 }],
    ['Star', 'Inner radius', '70', { starInnerRatio: 0.7 }],
    ['Star', 'Stroke width', '20', { stroke: { colour: '#16181D', width: 20 } }],
  ];
  for (const [shape, name, typed, expected] of numbers) {
    await button(page, shape).click();
    await oneStep(page, () => type(page, name, typed));
    expect(await last(page, 'shape'), name).toMatchObject(expected);
    await undo(page).click();
    await undo(page).click();
  }
  await button(page, 'Star').click();
  await type(page, 'Stroke width', '20');
  await oneStep(page, () => pickColour(page, 'Stroke colour', '#00AA88'));
  await oneStep(page, () => pickColour(page, 'Fill colour', '#FFCC00'));
  expect(await last(page, 'shape')).toMatchObject({ fill: '#FFCC00', stroke: { colour: '#00AA88', width: 20 } });

  await button(page, 'Blob').click();
  await oneStep(page, () => button(page, 'New shape').click());
  expect(await last(page, 'shape')).toMatchObject({ kind: 'blob', blobSeed: 2 });
});

test('shows only the controls that act on the selected shapes', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Shapes');
  await button(page, 'Line').click();
  await expect(button(page, /^Fill colour: /)).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Inspector' }).getByRole('button', { name: /^Fill: / })).toHaveCount(0);
  // A line without a stroke would be gone.
  await type(page, 'Stroke width', '0');
  expect((await last(page, 'shape')).stroke?.width).toBe(1);

  // A pill keeps round ends at any size, and its field shows the radius that is drawn.
  await button(page, 'Pill').click();
  const pill = await last(page, 'shape');
  await expect(field(page, 'Corner radius')).toHaveValue(String(Math.floor(pill.h / 2)));

  await button(page, 'Star').click();
  await (await editorStore(page)).evaluate((store) => {
    store.dispatch({ type: 'selectAll' });
  });
  await expect(panel(page).getByRole('heading', { name: '3 selected shapes' })).toBeVisible();
  await expect(field(page, 'Corner radius')).toHaveCount(0);
  await expect(field(page, 'Star points')).toHaveCount(0);
  await expect(button(page, 'Stroke colour: Mixed')).toBeVisible();
  await type(page, 'Stroke width', '0');
  expect((await layers(page)).map((layer) => layer.type === 'shape' && layer.stroke?.width)).toEqual([1, 0, 0]);
});

test('changes the texts, the style and the colours of a badge', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Badges');
  await button(page, 'Rating').click();
  const value = panel(page).getByRole('textbox', { name: 'Value' });
  await oneStep(page, () => value.fill('3.5'));
  await oneStep(page, () => panel(page).getByRole('textbox', { name: 'Label' }).fill('90 ratings'));
  await oneStep(page, () => pickColour(page, 'Text colour', '#FFD166'));
  await oneStep(page, () => pickColour(page, 'Background colour', '#223355'));
  await oneStep(page, () => panel(page).getByRole('radio', { name: 'Outline' }).check());
  expect(await last(page, 'badge')).toMatchObject({ value: { en: '3.5' }, label: { en: '90 ratings' }, colours: { foreground: '#FFD166', background: '#223355' }, variant: 'outline' });
  const background = button(page, /^Background colour: /);
  await background.focus();
  await expect(background).toBeFocused();
  await expect(background).toHaveAttribute('aria-disabled', 'true');
  await expect(background).toHaveAccessibleDescription('An outline badge has no background to colour.');
  await background.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // One stay in the field is one step, and the undo key there steps the project.
  await value.focus();
  await page.keyboard.press('End');
  await page.keyboard.type('789');
  expect((await last(page, 'badge')).value).toEqual({ en: '3.5789' });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  expect((await last(page, 'badge')).value).toEqual({ en: '3.5' });
  await expect(value).toBeFocused();
});

test('finds objects by name and tag, says how many, and gives all back when the search is cleared', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Objects');
  const grid = panel(page).getByRole('group', { name: 'Objects' });
  await expect(count(page)).toHaveText('96 objects');
  await expect(grid.getByRole('button')).toHaveCount(96);
  await expect(grid.getByRole('group', { name: 'Awards' })).toBeVisible();
  await search(page).fill('leaves');
  await expect(count(page)).toHaveText('2 objects');
  await expect(grid.getByRole('button', { name: 'Leaf' })).toBeVisible();
  await search(page).fill('zebra');
  await expect(count(page)).toHaveText('No objects match “zebra”.');
  await expect(grid).toHaveCount(0);
  await button(page, 'Clear search').press('Enter');
  await expect(search(page)).toBeFocused();
  await expect(search(page)).toHaveValue('');
  await expect(grid.getByRole('button')).toHaveCount(96);
});

test('draws only the tiles in view', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Objects');
  const drawn = () => panel(page).locator('.object-tile canvas').evaluateAll((nodes) => nodes.filter((node) => (node as HTMLCanvasElement).width === 144).length);
  await expect.poll(drawn).toBeGreaterThan(8);
  expect(await drawn()).toBeLessThan(60);
  await button(page, 'Spring').scrollIntoViewIfNeeded();
  await expect.poll(() => button(page, 'Spring').locator('canvas').evaluate((node) => (node as HTMLCanvasElement).width)).toBe(144);
  expect(await drawn()).toBeLessThan(60);
});

test('adds, tints and replaces an object, each as one step', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Objects');
  const grid = panel(page).getByRole('group', { name: 'Objects' });
  await expect(grid.locator('.object-tile[tabindex="0"]')).toHaveCount(1);
  await search(page).focus();
  await page.keyboard.press('Tab');
  await expect(button(page, 'Trophy')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(button(page, 'Podium')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowLeft');
  await expect(button(page, 'Trophy')).toBeFocused();
  await oneStep(page, async () => {
    await button(page, 'Trophy').press('Enter');
    await expect(button(page, 'Trophy')).toBeFocused();
    await expect(announcement(page)).toHaveText('Trophy added to the slide.');
  });
  expect(await last(page, 'element')).toMatchObject({ name: 'Trophy', elementId: 'trophy', w: 528, h: 528 });

  // The bar of the selected object covers the bottom of the grid; a tile the keys reach is scrolled clear of it.
  await button(page, 'Trophy').focus();
  for (let row = 0; row < 12; row += 1) {
    await page.keyboard.press('ArrowDown');
    const gap = await page.evaluate(() => (document.querySelector('.object-actions')?.getBoundingClientRect().top ?? 0) - (document.activeElement?.getBoundingClientRect().bottom ?? Infinity));
    expect(gap).toBeGreaterThanOrEqual(0);
  }

  await oneStep(page, () => button(page, 'Tint').click());
  await oneStep(page, () => pickColour(page, 'Tint colour', '#D90429'));
  await oneStep(page, () => type(page, 'Tint strength', '50'));
  expect((await last(page, 'element')).tint).toBe('#D9042980');
  await pickColour(page, 'Tint colour', '#0F766E');
  expect((await last(page, 'element')).tint).toBe('#0F766E80');

  const before = await last(page, 'element');
  await button(page, 'Replace').click();
  await expect(panel(page)).toContainText('Choose the object that takes its place.');
  await search(page).fill('rocket');
  await oneStep(page, () => button(page, 'Rocket').click());
  await expect(announcement(page)).toHaveText('Replaced with Rocket.');
  expect(await last(page, 'element')).toEqual({ ...before, elementId: 'rocket', name: 'Rocket' });
  await expect(button(page, 'Replace')).toHaveAttribute('aria-pressed', 'false');
  expect(await layers(page)).toHaveLength(1);

  await oneStep(page, () => button(page, 'Tint').click());
  expect(await last(page, 'element')).not.toHaveProperty('tint');
});

test('says that an object was replaced last, even right after its tint changed', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Objects');
  // Before the first text, whose gap would otherwise end on the real clock.
  await pauseClock(page);
  await button(page, 'Trophy').click();
  await button(page, 'Tint').click();
  await page.clock.runFor(1000);
  await type(page, 'Tint strength', '50');
  await button(page, 'Replace').click();
  await button(page, 'Rocket').click();
  expect(await last(page, 'element')).toMatchObject({ elementId: 'rocket' });
  // Longer than a changed value waits before it is read out, and than the texts before this one need.
  await page.clock.runFor(3000);
  await expect(announcement(page)).toHaveText('Replaced with Rocket.');
});

test('draws a layer that spans on the neighbouring slide too, and says why one in a group cannot', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Shapes');
  await button(page, 'Star').click();
  const store = await editorStore(page);
  await store.evaluate((editor) => {
    const { project: current, slideId } = editor.getState();
    const [star] = current.slides[0]?.layers ?? [];
    editor.dispatch({ type: 'addSlide', name: 'Second' });
    editor.dispatch({ type: 'setCurrentSlide', slideId });
    if (star) {
      editor.dispatch({ type: 'select', layerIds: [star.id] });
      editor.dispatch({ type: 'resizeLayer', layerId: star.id, x: 1100, y: star.y, w: star.w, h: star.h });
    }
  });
  await zoomSettled(page);
  const span = page.getByRole('button', { name: 'Span across slides', exact: true });
  await expect(span).toHaveAttribute('aria-pressed', 'false');
  const empty = await picture(page, 1);
  await span.press('Enter');
  await expect(span).toHaveAttribute('aria-pressed', 'true');
  expect(await last(page, 'shape')).toMatchObject({ spanSlides: true });
  await expect.poll(() => picture(page, 1)).not.toBe(empty);
  await undo(page).click();
  await expectPicture(() => picture(page, 1), empty, 'the undo brings back the empty picture of the second slide');
  await redo(page).click();
  expect(await last(page, 'shape')).toMatchObject({ spanSlides: true });

  await store.evaluate((editor) => {
    editor.dispatch({ type: 'groupLayers', layerIds: editor.getState().selection, name: 'Group' });
    const star = editor.getState().project.slides[0]?.layers.find((layer) => layer.type === 'shape');
    if (star) editor.dispatch({ type: 'select', layerIds: [star.id] });
  });
  await expect(span).toHaveAttribute('aria-disabled', 'true');
  await expect(span).toHaveAccessibleDescription('A layer in a group stays on its slide. Take it out of the group first.');
  const kept = await project(page);
  await span.press('Enter');
  expect(await project(page)).toEqual(kept);
});

test('offers the span toggle for a badge and an object, and not for a text', async () => {
  launched = await launch();
  const { page } = launched;
  const span = page.getByRole('button', { name: 'Span across slides', exact: true });
  await open(page, 'Badges');
  await button(page, 'Rank').click();
  await span.click();
  expect((await last(page, 'badge')).spanSlides).toBe(true);
  await open(page, 'Objects');
  await button(page, 'Trophy').click();
  await span.click();
  expect((await last(page, 'element')).spanSlides).toBe(true);
  await tab(page, 'Text').click();
  await page.getByRole('button', { name: 'Add text' }).click();
  await expect(span).toHaveCount(0);
});

test('keeps the focus in the section when the layer its controls belong to is removed', async () => {
  launched = await launch();
  const { page } = launched;
  for (const [section, tile, control] of [['Shapes', 'Star', 'Stroke width'], ['Badges', 'Rank', 'Value'], ['Objects', 'Trophy', 'Tint']] as const) {
    await open(page, section);
    // From the tile that added it: the tile stays.
    await button(page, tile).press('Enter');
    await page.keyboard.press('Delete');
    expect(await layers(page), section).toEqual([]);
    await expect(button(page, tile)).toBeFocused();
    // From one of its controls, which goes with it.
    await button(page, tile).press('Enter');
    await panel(page).getByLabel(control, { exact: true }).or(button(page, control)).first().focus();
    await (await editorStore(page)).evaluate((store) => {
      store.dispatch({ type: 'deleteLayers', layerIds: store.getState().selection });
    });
    await expect(panel(page)).toBeFocused();
  }
});

test('leaves a locked layer as it is and says so, and refuses a layer past the limit of the slide', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Shapes');
  await button(page, 'Star').click();
  const store = await editorStore(page);
  await store.evaluate((editor) => {
    editor.dispatch({ type: 'setLayerProps', layerIds: editor.getState().selection, patch: { locked: true } });
  });
  await expect(field(page, 'Star points')).toBeDisabled();
  await expect(panel(page)).toContainText('1 locked layer keeps its look and place.');
  await store.evaluate((editor) => {
    const [star] = editor.getState().project.slides[0]?.layers ?? [];
    if (star) editor.dispatch({ type: 'pasteLayers', layers: Array.from({ length: 499 }, () => ({ ...star, id: crypto.randomUUID() })) });
  });
  expect(await layers(page)).toHaveLength(500);
  await button(page, 'Ring').click();
  expect(await layers(page)).toHaveLength(500);
  await expect(announcement(page)).toHaveText('This slide holds the most layers it can, so nothing was added.');
  await expect(panel(page)).toContainText('nothing was added.');
  await store.evaluate((editor) => {
    editor.dispatch({ type: 'addSlide', name: 'Second' });
  });
  await expect(panel(page)).not.toContainText('nothing was added.');
  await store.evaluate((editor) => {
    editor.dispatch({ type: 'setCurrentSlide', slideId: editor.getState().project.slides[0]?.id ?? '' });
  });
  await expect(panel(page)).not.toContainText('nothing was added.');
});

test('adds, replaces or redraws once for one held key', async () => {
  launched = await launch();
  const { page } = launched;
  for (const [section, tile] of [['Shapes', 'Blob'], ['Badges', 'Rank'], ['Objects', 'Trophy']] as const) {
    await open(page, section);
    await button(page, tile).focus();
    for (const modifier of [undefined, 'Shift', 'Control', 'Meta']) {
      const before = (await layers(page)).length;
      if (modifier) await page.keyboard.down(modifier);
      await holdKey(page, 'Enter');
      if (modifier) await page.keyboard.up(modifier);
      const added = (await layers(page)).length - before;
      if (modifier) expect(added, `${tile}, ${modifier}`).toBeLessThanOrEqual(1);
      else expect(added, tile).toBe(1);
      await expect(button(page, tile)).toBeFocused();
    }
    await holdKey(page, 'Space');
    // A new press adds again.
    const before = (await layers(page)).length;
    await page.keyboard.press('Enter');
    expect((await layers(page)).length, tile).toBe(before + 1);
    if (section === 'Shapes') {
      await button(page, 'New shape').focus();
      await holdKey(page, 'Enter');
      expect(await last(page, 'shape')).toMatchObject({ blobSeed: 2 });
    }
  }
  const before = (await layers(page)).length;
  await button(page, 'Replace').focus();
  await holdKey(page, 'Enter');
  await expect(button(page, 'Replace')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('ArrowRight');
  await expect(button(page, 'Medal')).toBeFocused();
  await holdKey(page, 'Enter');
  expect((await layers(page)).filter((layer) => layer.name === 'Medal')).toHaveLength(1);
  expect(await layers(page)).toHaveLength(before);
});

test('waits for a replacement only until Escape, another selection, another tab or one pick, and says that it waits', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Objects');
  await button(page, 'Trophy').click();
  await button(page, 'Heart').click();
  const store = await editorStore(page);
  const [trophy = '', heart = ''] = (await layers(page)).map((layer) => layer.id);
  const select = (layerIds: string[]) => store.evaluate((editor, ids) => { editor.dispatch({ type: 'select', layerIds: ids }); }, layerIds);
  const replace = button(page, 'Replace');
  const hint = panel(page).getByText('Choose the object that takes its place.');
  const wait = async (): Promise<void> => {
    await select([trophy]);
    await expect(replace).toHaveAttribute('aria-pressed', 'false');
    await replace.click();
    await expect(replace).toHaveAttribute('aria-pressed', 'true');
    await expect(hint).toBeVisible();
    await expect(announcement(page)).toHaveText('Choose the object that takes its place.');
  };
  const ends: [name: string, act: () => Promise<void>][] = [
    ['Escape on the button', () => page.keyboard.press('Escape')],
    ['Escape in the search', () => search(page).press('Escape')],
    ['Escape on the slide', async () => {
      await page.getByRole('listbox', { name: 'Slides' }).getByRole('option').first().press('Escape');
    }],
    ['nothing selected', () => select([])],
    ['another object selected', () => select([heart])],
    ['another object selected as well', () => select([trophy, heart])],
    ['another tab', async () => {
      await tab(page, 'Shapes').click();
      await tab(page, 'Objects').click();
    }],
    ['another section', async () => {
      await tab(page, 'Text').click();
      await tab(page, 'Elements').click();
    }],
  ];
  for (const [name, act] of ends) {
    await wait();
    await act();
    await expect(hint, name).toHaveCount(0);
    await select([trophy]);
    await expect(replace, name).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Rocket').click();
    expect((await layers(page)).map((layer) => layer.name), name).toEqual(['Trophy', 'Heart', 'Rocket']);
    await undo(page).click();
  }
  // Escape ends the wait before it lets the object go.
  await wait();
  await page.keyboard.press('Escape');
  await expect(announcement(page)).toHaveText('Nothing was replaced.');
  expect(await store.evaluate((editor) => editor.getState().selection)).toEqual([trophy]);
  await wait();
  await button(page, 'Rocket').click();
  await button(page, 'Medal').click();
  expect((await layers(page)).map((layer) => layer.name)).toEqual(['Rocket', 'Heart', 'Medal']);
});

test('keeps the name the user gave an object that is replaced', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Objects');
  await button(page, 'Trophy').click();
  await (await editorStore(page)).evaluate((store) => {
    store.dispatch({ type: 'setLayerProps', layerIds: store.getState().selection, patch: { name: 'First prize' } });
  });
  await button(page, 'Replace').click();
  await button(page, 'Rocket').click();
  expect(await last(page, 'element')).toMatchObject({ elementId: 'rocket', name: 'First prize' });
});

// Text or parts wider than their box, a control that reaches past the section, or a page taller than its window.
const overflowing = (page: Page): Promise<string[]> =>
  panel(page).evaluate((node) => {
    // Without the scrollbar, whose width the content may not use.
    const [left, right] = [node.getBoundingClientRect().left, node.getBoundingClientRect().left + node.clientWidth];
    const parts = [...node.querySelectorAll<HTMLElement>('*')].filter((element) => {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || element.closest('.visually-hidden, input[type="range"], svg')) return false;
      // The bar of a selected object reaches through the section's padding, out of its two wrappers.
      const cut = !element.matches('.elements-panel, .elements-body') && element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).display !== 'inline' && !element.matches('input');
      return cut || box.right > right + 0.5 || box.left < left - 0.5;
    });
    // A word whose letters stand on more than one line; two words may.
    const broken: string[] = [];
    const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode;
      if (text.parentElement?.closest('.visually-hidden, textarea')) continue;
      for (const { index, 0: word } of (text.textContent ?? '').matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(text, index);
        range.setEnd(text, index + word.length);
        // A break after a hyphen is a proper one.
        if (!word.includes('-') && new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1) broken.push(`"${word}" is broken`);
      }
    }
    const page = document.documentElement;
    return [...broken, ...parts.map((element) => `${element.className || element.tagName} ${element.textContent.slice(0, 30)}`), ...(page.scrollHeight > window.innerHeight ? [`the page is ${String(page.scrollHeight)} high`] : [])];
  });

const barLeavesRoom = async (page: Page, most: number): Promise<void> => {
  const share = await panel(page).evaluate((node) => (node.querySelector('.object-actions')?.getBoundingClientRect().height ?? Infinity) / node.clientHeight);
  expect(share, 'share of the section under the bar').toBeLessThan(most);
};

/** The ring of the focused strength slider stays between the number box above it and the end of the section. */
const strengthRingFits = async (page: Page): Promise<void> => {
  await field(page, 'Tint strength').focus();
  await page.keyboard.press('Tab');
  const slider = panel(page).getByRole('slider', { name: 'Tint strength slider' });
  await expect(slider).toBeFocused();
  await expect(slider).toHaveCSS('outline-style', 'solid');
  const room = await slider.evaluate((node) => {
    const { outlineWidth, outlineOffset } = getComputedStyle(node);
    const reach = Number.parseFloat(outlineWidth) + Number.parseFloat(outlineOffset);
    const { top, bottom } = node.getBoundingClientRect();
    const box = node.parentElement?.querySelector('.number-box')?.getBoundingClientRect().bottom ?? Infinity;
    const end = node.closest('.section-body')?.getBoundingClientRect().bottom ?? -Infinity;
    return { above: top - reach - box, below: end - bottom - reach };
  });
  expect(room.above, 'between the box and the ring').toBeGreaterThan(0);
  expect(room.below, 'under the ring').toBeGreaterThanOrEqual(0);
};

/** Between each number box of the open tint popover and its slider. */
const tintPopoverGaps = async (page: Page): Promise<number[]> => {
  await button(page, /^Tint colour: /).click();
  const gaps = await page.getByRole('dialog', { name: 'Tint colour' }).locator('.number-field').evaluateAll((fields) =>
    fields.map((node) => (node.querySelector('.number-slider')?.getBoundingClientRect().left ?? 0) - (node.querySelector('.number-box')?.getBoundingClientRect().right ?? 0)));
  await page.keyboard.press('Escape');
  return gaps.map(Math.round);
};

const sizePage = async (app: ElectronApplication, page: Page, content: { width: number; height: number }): Promise<void> => {
  await app.evaluate(({ BrowserWindow }, size) => {
    const [window] = BrowserWindow.getAllWindows();
    if (!window) return;
    const [width = 0, height = 0] = window.getSize();
    const [pageWidth = 0, pageHeight = 0] = window.getContentSize();
    // On a Windows runner the section of the smallest window was 583 px high; a page of 1084 by 635 gives that height here with scrollbars that take width.
    // As the minimum it also holds on a small screen, where macOS cuts any window to the work area but never below its minimum.
    window.setMinimumSize(size.width + width - pageWidth, size.height + height - pageHeight);
    window.setContentSize(size.width, size.height);
  }, content);
  await expect.poll(() => page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))).toEqual(content);
};

// Scrollbars that take width show on macOS only when asked for; elsewhere they are always so.
const wideScrollbars = process.platform === 'darwin' ? ['-AppleShowScrollBars', 'Always'] : [];
for (const { name, args, area, content } of [
  { name: 'a 1100 by 700 window', args: [], area: undefined, content: undefined },
  { name: 'a page of 1084 by 655 at one pixel per point with scrollbars that take width', args: ['--force-device-scale-factor=1', ...wideScrollbars], area: undefined, content: { width: 1084, height: 655 } },
  { name: 'a page of 1084 by 635 at one pixel per point with scrollbars that take width', args: ['--force-device-scale-factor=1', ...wideScrollbars], area: undefined, content: { width: 1084, height: 635 } },
  { name: 'a 1024 by 768 work area at one pixel per point with scrollbars that take width', args: ['--force-device-scale-factor=1', ...wideScrollbars], area: '0,0,1024,768', content: undefined },
]) {
  test(`fits the section without overflow at ${name}, in dark and light`, async () => {
    launched = await launch(args, undefined, area === undefined ? {} : { preload: join(import.meta.dirname, 'work-area.js'), env: { FRAMEQUILT_WORK_AREA: area } });
    const { app, page } = launched;
    if (area === undefined) {
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.setSize(1100, 700);
      });
      if (content) await sizePage(app, page, content);
    }
    const check = async (state: string): Promise<void> => {
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme });
        await settle(page);
        expect(await overflowing(page), `${state}, ${colorScheme}`).toEqual([]);
      }
    };
    for (const [section, tile] of [['Badges', 'Review quote'], ['Shapes', 'Star'], ['Objects', 'Hot-air balloon']] as const) {
      await open(page, section);
      await check(section);
      await button(page, tile).click();
      if (section === 'Objects') {
        const middle = async (name: string): Promise<number> => button(page, name).evaluate((node) => { const box = node.getBoundingClientRect(); return Math.round(box.top + box.height / 2); });
        expect(Math.abs((await middle('Tint')) - (await middle('Replace'))), 'Tint on the line of Replace').toBeLessThanOrEqual(1);
        await button(page, 'Tint').click();
      }
      await check(`${section}, one selected`);
      if (section === 'Objects') {
        await barLeavesRoom(page, 0.25);
        expect(await tintPopoverGaps(page), 'gaps in the tint popover').toEqual([8, 8, 8]);
        await strengthRingFits(page);
      }
    }
    await button(page, 'Replace').click();
    await check('replacing');
    // One line more says what to do.
    await barLeavesRoom(page, 0.3);
    await search(page).fill('an object that no pack could ever hold by any name');
    await check('nothing found');
    await open(page, 'Stickers');
    await check('Stickers');
    for (const [section, tile] of [['Badges', 'Review quote'], ['Badges', 'Editors’ choice'], ['Badges', 'Downloads'], ['Shapes', 'Rectangle'], ['Objects', 'Hot-air balloon']] as const) {
      await open(page, section);
      await button(page, tile).click();
      await button(page, 'Save as my element').click();
      await expect(announcement(page)).toHaveText(`${tile} saved to Stickers.`);
    }
    await open(page, 'Stickers');
    await expect(sticker(page, 'Review quote')).toBeVisible();
    await check('Stickers, five saved');
    await (await editorStore(page)).evaluate((store) => { store.dispatch({ type: 'selectAll' }); });
    await check('Stickers, several selected');
  });
}

/** The controls of the open popover that reach out of the window or that a pointer at their centre does not meet. */
const outOfReach = (page: Page, name: string): Promise<{ controls: number; missed: string[] }> =>
  page.getByRole('dialog', { name }).evaluate((node) => {
    const controls = [...node.querySelectorAll<HTMLElement>('button, input')];
    const missed = controls.filter((control) => {
      const box = control.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      const inside = box.left >= 0 && box.top >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight;
      // The text of a choice lies over its radio and presses it.
      return !inside || !top || !(control.closest('label') ?? control).contains(top);
    });
    return { controls: controls.length, missed: missed.map((control) => control.getAttribute('aria-label') ?? control.id) };
  });

for (const { name, args, content } of [
  { name: 'the size the window opens with', args: [], content: undefined },
  { name: 'a page of 1084 by 635 at one pixel per point with scrollbars that take width', args: ['--force-device-scale-factor=1', ...wideScrollbars], content: { width: 1084, height: 635 } },
]) {
  test(`keeps every control of the tint colour in reach of the pointer at ${name}, in dark and light`, async () => {
    launched = await launch(args);
    const { app, page } = launched;
    if (content) await sizePage(app, page, content);
    await open(page, 'Objects');
    await button(page, 'Trophy').click();
    await button(page, 'Tint').click();
    await button(page, /^Tint colour: /).click();
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await settle(page);
      expect(await outOfReach(page, 'Tint colour'), colorScheme).toEqual({ controls: 42, missed: [] });
    }
  });
}

test('keeps the last tint of a drag as one step', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Objects');
  await button(page, 'Trophy').click();
  await button(page, 'Tint').click();
  const before = await last(page, 'element');
  const track = panel(page).getByRole('slider', { name: 'Tint strength slider' });
  const box = await track.boundingBox();
  if (!box) throw new Error('no strength slider');
  await oneStep(page, async () => {
    await page.mouse.move(box.x + box.width - 8, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
  });
  const layer: ElementLayer = await last(page, 'element');
  expect(layer.tint).not.toBe(before.tint);
  expect(layer.tint).toMatch(/^#3D5AFE[0-9A-F]{2}$/);
});

test('draws a tint softer while it is dragged, and as sharp as ever once it is let go', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Objects');
  // Two objects share the pixels of a draft, so each is soft at any screen density.
  await button(page, 'Trophy').click();
  await button(page, 'Rocket').click();
  await (await editorStore(page)).evaluate((store) => { store.dispatch({ type: 'selectAll' }); });
  await button(page, 'Tint').click();
  const box = await panel(page).getByRole('slider', { name: 'Tint strength slider' }).boundingBox();
  if (!box) throw new Error('no strength slider');
  await page.mouse.move(box.x + box.width - 8, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
  const held = await project(page);
  await settle(page);
  const draft = await picture(page);
  await page.mouse.up();
  expect(await project(page)).toEqual(held);
  await expect.poll(() => picture(page)).not.toBe(draft);
  await settle(page);
  const released = await picture(page);
  // The same project drawn again with no drag near it.
  await undo(page).click();
  await expect.poll(() => picture(page)).not.toBe(released);
  await redo(page).click();
  await expectPicture(() => picture(page), released, 'the redo draws the picture from after the drag again');
});

test('shows the selected object in its bar as the slide does, with its tint', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Objects');
  await button(page, 'Trophy').click();
  const shown = () => panel(page).locator('.object-actions canvas').evaluate((node) => (node as HTMLCanvasElement).toDataURL());
  await expect.poll(async () => (await shown()).length).toBeGreaterThan(1000);
  const plain = await shown();
  await button(page, 'Tint').click();
  await expect.poll(shown).not.toBe(plain);
  await expect.poll(async () => (await shown()).length).toBeGreaterThan(1000);
  await button(page, 'Tint').click();
  await expectPicture(shown, plain, 'the bar shows the object without its tint again');
});

test('leaves Escape to a dialog, a popover or a menu above the panel, and goes on waiting for a replacement', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Objects');
  await button(page, 'Trophy').click();
  await button(page, 'Tint').click();
  const replace = button(page, 'Replace');
  await replace.click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  const tint = page.getByRole('dialog', { name: 'Tint colour' });
  const menu = page.getByRole('menu', { name: 'Layer actions' });
  const above: [name: string, shown: typeof settings, show: () => Promise<void>][] = [
    ['settings', settings, () => page.getByRole('button', { name: 'Settings' }).click()],
    ['settings, pressed beside', settings, async () => {
      await page.getByRole('button', { name: 'Settings' }).click();
      await page.mouse.click(5, 300);
    }],
    ['shortcuts', shortcuts, () => page.getByRole('button', { name: 'Keyboard shortcuts' }).click()],
    ['tint colour', tint, () => button(page, /^Tint colour: /).click()],
    ['menu', menu, () => page.getByRole('listbox', { name: 'Slides' }).getByRole('option').first().press('Shift+F10')],
  ];
  for (const [name, shown, show] of above) {
    await show();
    await expect(shown, name).toBeVisible();
    // Held: the repeats belong to what the first press closed.
    await holdKey(page, 'Escape');
    await expect(shown, name).toBeHidden();
    await expect(replace, name).toHaveAttribute('aria-pressed', 'true');
  }
  await page.keyboard.press('Escape');
  await expect(replace).toHaveAttribute('aria-pressed', 'false');
});

test('keeps the object selected when Escape on the slide ends the wait for a replacement', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Objects');
  await button(page, 'Trophy').click();
  const selection = async () => (await editorStore(page)).evaluate((store) => store.getState().selection);
  const selected = await selection();
  await button(page, 'Replace').click();
  const slide = page.getByRole('listbox', { name: 'Slides' }).getByRole('option').first();
  await slide.press('Escape');
  await expect(button(page, 'Replace')).toHaveAttribute('aria-pressed', 'false');
  expect(await selection()).toEqual(selected);
  await slide.press('Escape');
  expect(await selection()).toEqual([]);
});

test('says once that the wait for a replacement ended, on every way out', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Objects');
  await button(page, 'Trophy').click();
  await page.evaluate(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    const region = document.querySelector('[data-testid="announcement"]');
    if (region) new MutationObserver(() => { if (region.textContent) said.push(region.textContent); }).observe(region, { childList: true });
  });
  const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said.filter((text) => text === 'Nothing was replaced.').length);
  const store = await editorStore(page);
  const [trophy = ''] = (await layers(page)).map((layer) => layer.id);
  const lock = (locked: boolean) => store.evaluate((editor, patch) => { editor.dispatch({ type: 'setLayerProps', layerIds: editor.getState().selection, patch }); }, { locked });
  const replace = button(page, 'Replace');
  const ends: [name: string, act: () => Promise<void>][] = [
    ['Escape', () => page.keyboard.press('Escape')],
    ['a second press', () => replace.click()],
    ['a lock', () => lock(true)],
    ['nothing selected', () => store.evaluate((editor) => { editor.dispatch({ type: 'clearSelection' }); })],
    ['another tab', () => tab(page, 'Shapes').click()],
    ['another section', () => tab(page, 'Text').click()],
    ['a removal', () => store.evaluate((editor) => { editor.dispatch({ type: 'deleteLayers', layerIds: editor.getState().selection }); })],
  ];
  for (const [index, [name, act]] of ends.entries()) {
    await tab(page, 'Elements').click();
    await tab(page, 'Objects').click();
    await store.evaluate((editor, id) => { editor.dispatch({ type: 'select', layerIds: [id] }); }, trophy);
    await lock(false);
    await replace.click();
    await expect(replace, name).toHaveAttribute('aria-pressed', 'true');
    await act();
    await expect.poll(said, name).toBe(index + 1);
    if (name === 'a second press' || name === 'a lock') await expect(replace, name).toHaveAttribute('aria-pressed', 'false');
  }
  await button(page, 'Trophy').click();
  await replace.click();
  await button(page, 'Rocket').click();
  await expect(announcement(page)).toHaveText('Replaced with Rocket.');
  // Longer than two texts need, so a late one would be counted.
  await page.waitForTimeout(600);
  expect(await said()).toBe(ends.length);
});

test('opens a colour with a held key and picks none with it', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Shapes');
  await button(page, 'Star').click();
  await open(page, 'Badges');
  await button(page, 'Rank').click();
  await open(page, 'Objects');
  await button(page, 'Trophy').click();
  await button(page, 'Tint').click();
  const store = await editorStore(page);
  const ids = (await layers(page)).map((layer) => layer.id);
  for (const [section, index, colour] of [['Shapes', 0, 'Fill colour'], ['Badges', 1, 'Text colour'], ['Objects', 2, 'Tint colour']] as const) {
    await open(page, section);
    await store.evaluate((editor, id) => { editor.dispatch({ type: 'select', layerIds: [id] }); }, ids[index] ?? '');
    const before = await project(page);
    await button(page, new RegExp(`^${colour}: `)).focus();
    await holdKey(page, 'Enter');
    await expect(page.getByRole('dialog', { name: colour })).toBeVisible();
    expect(await project(page), colour).toEqual(before);
    // A new press picks.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    expect(await project(page), colour).not.toEqual(before);
    await page.keyboard.press('Escape');
  }
});

test('closes an open colour when a redo makes it unavailable', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Badges');
  await button(page, 'Rating').click();
  await panel(page).getByRole('radio', { name: 'Outline' }).check();
  await undo(page).click();
  await button(page, /^Background colour: /).click();
  const colour = page.getByRole('dialog', { name: 'Background colour' });
  await expect(colour).toBeVisible();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+Shift+z');
  await expect(colour).toHaveCount(0);
  await expect(button(page, /^Background colour: /)).toHaveAttribute('aria-disabled', 'true');
});

test('takes a stroke colour only for a stroke that shows', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Shapes');
  await button(page, 'Star').click();
  const stroke = button(page, /^Stroke colour: /);
  const before = await project(page);
  await stroke.focus();
  await stroke.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(stroke).toHaveAttribute('aria-disabled', 'true');
  await expect(stroke).toHaveAccessibleDescription('A stroke of width 0 does not show. Give it a width first.');
  expect(await project(page)).toEqual(before);
  await type(page, 'Stroke width', '20');
  await oneStep(page, () => pickColour(page, 'Stroke colour', '#00AA88'));
});

const select = async (page: Page, layerIds: string[]): Promise<void> => {
  await (await editorStore(page)).evaluate((store, ids) => { store.dispatch({ type: 'select', layerIds: ids }); }, layerIds);
};
const save = async (page: Page, name: string): Promise<void> => {
  await button(page, 'Save as my element').click();
  await expect(announcement(page)).toHaveText(`${name} saved to Stickers.`);
};
/** Starts the app on a new profile whose file of saved elements holds `content`. */
const launchWith = async (content: string, args: string[] = [], options?: LaunchOptions): Promise<{ app: ElectronApplication; page: Page; file: string }> => {
  const userData = await realpath(await mkdtemp(join(tmpdir(), 'framequilt-e2e-')));
  await mkdir(join(userData, 'elements'));
  const file = join(userData, 'elements', 'mine.json');
  await writeFile(file, content);
  launched = await launch(args, userData, options);
  return { app: launched.app, page: launched.page, file };
};
const savedStar = { id: '00000000-0000-4000-8000-000000000001', name: 'Star', type: 'shape', kind: 'star', fill: '#E8590C', x: 0, y: 0, w: 528, h: 502, rotation: 0, opacity: 1, locked: false, hidden: false };
const savedObject = { ...savedStar, id: '00000000-0000-4000-8000-000000000002', name: 'Old cup', type: 'element', packId: 'gone.pack', elementId: 'cup', kind: undefined, fill: undefined };

test('keeps a shape, a badge and a tinted object across a restart, and each placed again draws the same picture', async () => {
  const first = await launch();
  launched = first;
  let { page } = first;
  const pictures: string[] = [];
  const originals: Layer[] = [];
  const picked = [['Shapes', 'Star'], ['Badges', 'Rank'], ['Objects', 'Trophy']] as const;
  for (const [section, tile] of picked) {
    await open(page, section);
    await button(page, tile).click();
    if (tile === 'Trophy') await button(page, 'Tint').click();
    const [layer] = await layers(page);
    if (!layer) throw new Error('nothing was added');
    await (await editorStore(page)).evaluate((store, id) => {
      store.dispatch({ type: 'rotateLayers', layerIds: [id], rotation: 30 });
      store.dispatch({ type: 'setLayerProps', layerIds: [id], patch: { opacity: 0.8, flipX: true, shadow: { colour: '#00000080', blur: 40, offsetX: 20, offsetY: 30 } } });
    }, layer.id);
    await settle(page);
    await expect.poll(() => picture(page)).not.toBe(pictures.at(-1));
    await zoomSettled(page);
    pictures.push(await picture(page));
    originals.push(...(await layers(page)));
    await save(page, tile);
    await expect(page.getByTestId('notice')).toHaveText(`${tile} saved to Stickers.`);
    await page.keyboard.press('Delete');
    expect(await layers(page)).toEqual([]);
  }
  await first.app.close();

  launched = await launch([], first.userData);
  ({ page } = launched);
  await open(page, 'Stickers');
  await expect(stickerNames(page)).toHaveText(['Trophy', 'Rank', 'Star']);
  for (const [index, [, tile]] of picked.entries()) {
    await oneStep(page, async () => {
      await sticker(page, tile).click();
      await expect(announcement(page)).toHaveText(`${tile} added to the slide.`);
    });
    const copies = await layers(page);
    expect(copies).toEqual([{ ...originals[index], id: expect.any(String) as unknown }]);
    expect(copies[0]?.id).not.toBe(originals[index]?.id);
    await expectPicture(() => picture(page), pictures[index] ?? '', `${tile} placed again draws the picture from before it was saved`);
    await undo(page).click();
  }
});

test('draws every part of a turned element with a shadow in its tile', async () => {
  const { page } = await launchWith(JSON.stringify({ version: 1, elements: [{ ...savedStar, kind: 'rect', w: 900, h: 100, rotation: 45, shadow: { colour: '#000000FF', blur: 0, offsetX: 0, offsetY: 200 } }] }));
  await open(page, 'Stickers');
  const edges = () =>
    sticker(page, 'Star').locator('canvas').evaluate((node) => {
      const canvas = node as HTMLCanvasElement;
      if (canvas.width === 0) return null;
      const { data } = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height) ?? { data: [] };
      let [inside, edge] = [0, 0];
      for (let y = 0; y < canvas.height; y += 1)
        for (let x = 0; x < canvas.width; x += 1) {
          if ((data[(y * canvas.width + x) * 4 + 3] ?? 0) === 0) continue;
          if (x === 0 || y === 0 || x === canvas.width - 1 || y === canvas.height - 1) edge += 1;
          else inside += 1;
        }
      return inside > 100 && edge === 0;
    });
  await expect.poll(edges).toBe(true);
});

test('saves only a badge, a shape or an object on its own, and says why not in the section and in both menus', async () => {
  launched = await launch();
  const { page } = launched;
  await open(page, 'Stickers');
  await expect(panel(page)).toContainText('Your own elements will be here. There are none yet.');
  await expect(panel(page)).toContainText('then press “Save as my element”');
  const action = button(page, 'Save as my element');
  const refused = async (reason: string): Promise<void> => {
    await expect(action).toHaveAttribute('aria-disabled', 'true');
    await expect(action).toHaveAccessibleDescription(reason);
    await action.press('Enter');
  };
  await refused('Select a badge, a shape or an object on the slide first.');

  await tab(page, 'Text').click();
  await page.getByRole('button', { name: 'Add text' }).click();
  await open(page, 'Shapes');
  await button(page, 'Star').click();
  await button(page, 'Ring').click();
  const [text = '', star = '', ring = ''] = (await layers(page)).map((layer) => layer.id);
  await open(page, 'Stickers');
  const slide = page.getByRole('listbox', { name: 'Slides' }).getByRole('option').first();
  const row = page.getByRole('treeitem', { selected: true }).first();
  const item = page.getByRole('menu', { name: 'Layer actions' }).getByRole('menuitem', { name: 'Save as my element' });
  for (const [ids, reason] of [[[text], 'Only a badge, a shape or an object can be saved.'], [[star, ring], 'Select one layer alone to save it.']] as const) {
    await open(page, 'Stickers');
    await select(page, [...ids]);
    await refused(reason);
    await slide.press('Shift+F10');
    await expect(item).toHaveAttribute('aria-disabled', 'true');
    await expect(item).toHaveAccessibleDescription(reason);
    await page.keyboard.press('Escape');
    await tab(page, 'Layers').click();
    await row.press('Shift+F10');
    await expect(item).toHaveAttribute('aria-disabled', 'true');
    await expect(item).toHaveAccessibleDescription(reason);
    await page.keyboard.press('Escape');
  }

  const kept = await project(page);
  await select(page, [star]);
  await slide.press('Shift+F10');
  await item.press('Enter');
  await expect(page.getByTestId('notice')).toHaveText('Star saved to Stickers.');
  await tab(page, 'Layers').click();
  await select(page, [ring]);
  await page.getByRole('treeitem', { name: /Ring/ }).press('Shift+F10');
  await item.click();
  await expect(page.getByTestId('notice')).toHaveText('Ring saved to Stickers.');
  await open(page, 'Stickers');
  await expect(stickerNames(page)).toHaveText(['Ring', 'Star']);
  expect(await project(page)).toEqual(kept);

  // A locked and hidden layer gives a copy that can be seen and changed.
  await (await editorStore(page)).evaluate((store) => {
    const layerIds = store.getState().selection;
    store.dispatch({ type: 'setLayerProps', layerIds, patch: { hidden: true } });
    store.dispatch({ type: 'setLayerProps', layerIds, patch: { locked: true } });
  });
  await action.click();
  await expect(stickerNames(page)).toHaveText(['Ring', 'Ring', 'Star']);
  await sticker(page, 'Ring').first().click();
  expect(await last(page, 'shape')).toMatchObject({ name: 'Ring', locked: false, hidden: false });
});

test('removes one element for one confirmed step, whatever is held or pressed twice, and gives the focus to the next', async () => {
  const elements = ['One', 'Two', 'Three', 'Four', 'Five'].map((name, index) => ({ ...savedStar, name, id: `00000000-0000-4000-8000-00000000001${String(index)}` }));
  const { page, file } = await launchWith(JSON.stringify({ version: 1, elements }));
  await open(page, 'Shapes');
  await button(page, 'Star').click();
  await open(page, 'Stickers');
  const kept = await project(page);
  const question = page.getByRole('dialog', { name: /^Remove “/ });
  const confirm = question.getByRole('button', { name: 'Remove element' });
  await expect(stickers(page).locator('[tabindex="0"]')).toHaveCount(2);

  // A held Delete only asks; Escape and Cancel keep the element and the focus.
  await sticker(page, 'One').focus();
  await page.keyboard.press('ArrowRight');
  await expect(sticker(page, 'Two')).toBeFocused();
  await holdKey(page, 'Delete');
  await expect(question).toHaveAccessibleName('Remove “Two” from Stickers?');
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await holdKey(page, 'Escape');
  await expect(question).toHaveCount(0);
  await expect(sticker(page, 'Two')).toBeFocused();
  // The rest of the held Escape does not reach the slide, where it would let the layer go.
  expect(await (await editorStore(page)).evaluate((store) => store.getState().selection.length)).toBe(1);

  // By keys: the Remove button, then the second step, each held.
  await page.keyboard.press('Tab');
  await expect(sticker(page, 'Remove Two')).toBeFocused();
  await holdKey(page, 'Enter');
  await expect(question).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(confirm).toBeFocused();
  await holdKey(page, 'Enter');
  await expect(question).toHaveCount(0);
  await expect(stickerNames(page)).toHaveText(['One', 'Three', 'Four', 'Five']);
  await expect(sticker(page, 'Three')).toBeFocused();
  await expect(announcement(page)).toHaveText('Two removed from Stickers.');

  // By pointer, each press doubled.
  await sticker(page, 'Three').hover();
  await sticker(page, 'Remove Three').dblclick();
  await expect(question).toHaveAccessibleName('Remove “Three” from Stickers?');
  const box = await confirm.boundingBox();
  if (!box) throw new Error('no confirm button');
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect(stickerNames(page)).toHaveText(['One', 'Four', 'Five']);
  await expect(question).toHaveCount(0);

  for (const [name, next] of [['Five', 'Four'], ['One', 'Four']] as const) {
    await sticker(page, name).focus();
    await page.keyboard.press('Delete');
    await confirm.press('Enter');
    await expect(sticker(page, next)).toBeFocused();
  }
  await page.keyboard.press('Delete');
  await confirm.press('Enter');
  await expect(button(page, 'Save as my element')).toBeFocused();
  await expect(panel(page)).toContainText('There are none yet.');
  // The key still means the list, not the layer on the slide.
  await page.keyboard.press('Delete');
  expect(await project(page)).toEqual(kept);
  await expect.poll(async () => JSON.parse(await readFile(file, 'utf8')) as unknown).toEqual({ version: 1, elements: [] });
});

type HolderWindow = { answerHolder: Record<'hold' | 'releaseFirst' | 'release', (channel: string) => void> & { waiting: (channel: string) => number } };
type HeldChannel = 'elements:list' | 'elements:save' | 'elements:remove';
const holder = (app: ElectronApplication, call: 'hold' | 'releaseFirst' | 'release', channel: HeldChannel) =>
  app.evaluate((_electron, [name, held]) => {
    (globalThis as unknown as HolderWindow).answerHolder[name](held);
  }, [call, channel] as const);
const answerWaits = (app: ElectronApplication, channel: HeldChannel) =>
  expect.poll(() => app.evaluate((_electron, held) => (globalThis as unknown as HolderWindow).answerHolder.waiting(held), channel)).toBeGreaterThan(0);
/** Removes the element that has the focus. */
const removeByKeys = async (page: Page): Promise<void> => {
  await page.keyboard.press('Delete');
  await page.getByRole('dialog', { name: /^Remove “/ }).getByRole('button', { name: 'Remove element' }).press('Enter');
};

test('keeps removed elements off the list and the focus in place when the answers to the removals arrive late', async () => {
  const elements = ['One', 'Two', 'Three'].map((name, index) => ({ ...savedStar, name, id: `00000000-0000-4000-8000-00000000001${String(index)}` }));
  const { app, page } = await launchWith(JSON.stringify({ version: 1, elements }), [], { preload: join(import.meta.dirname, 'answer-holder.js') });
  const answer = async (name: string) => {
    await answerWaits(app, 'elements:remove');
    await holder(app, 'releaseFirst', 'elements:remove');
    // Said only after the list of the answer is taken in.
    await expect(announcement(page)).toHaveText(`${name} removed from Stickers.`);
  };
  await open(page, 'Stickers');
  await holder(app, 'hold', 'elements:remove');
  await sticker(page, 'One').focus();
  await removeByKeys(page);
  await expect(sticker(page, 'Two')).toBeFocused();
  await removeByKeys(page);
  await expect(sticker(page, 'Three')).toBeFocused();

  // This answer still lists Two.
  await answer('One');
  expect(await stickerNames(page).allTextContents()).toEqual(['Three']);
  await removeByKeys(page);
  await expect(button(page, 'Save as my element')).toBeFocused();
  for (const name of ['Two', 'Three']) {
    await answer(name);
    expect(await stickerNames(page).count()).toBe(0);
    await expect(button(page, 'Save as my element')).toBeFocused();
  }
});

test('keeps a removed element off the list when the answers to an earlier reading and an earlier save arrive before that of the removal', async () => {
  const elements = ['One', 'Two'].map((name, index) => ({ ...savedStar, name, id: `00000000-0000-4000-8000-00000000001${String(index)}` }));
  const { app, page } = await launchWith(JSON.stringify({ version: 1, elements }), [], { preload: join(import.meta.dirname, 'answer-holder.js') });
  await open(page, 'Stickers');
  await expect(stickerNames(page)).toHaveText(['One', 'Two']);
  await open(page, 'Shapes');
  await button(page, 'Star').click();
  for (const channel of ['elements:list', 'elements:save', 'elements:remove'] as const) await holder(app, 'hold', channel);

  // Main has made both answers before the removal is asked for, so both still list One.
  await open(page, 'Stickers');
  await answerWaits(app, 'elements:list');
  await button(page, 'Save as my element').click();
  await answerWaits(app, 'elements:save');
  await sticker(page, 'One').focus();
  await removeByKeys(page);
  await expect(sticker(page, 'Two')).toBeFocused();
  await answerWaits(app, 'elements:remove');

  await holder(app, 'release', 'elements:list');
  // Main answers in order, so once this answer is here the held one has arrived too.
  await page.evaluate(() => (window as unknown as { framequilt: { listElements: () => Promise<unknown> } }).framequilt.listElements());
  expect(await stickerNames(page).allTextContents()).toEqual(['Two']);
  await holder(app, 'release', 'elements:save');
  await expect(page.getByTestId('notice')).toHaveText('Star saved to Stickers.');
  expect(await stickerNames(page).allTextContents()).toEqual(['Star', 'Two']);
  await holder(app, 'release', 'elements:remove');
  await expect(announcement(page)).toHaveText('One removed from Stickers.');
  expect(await stickerNames(page).allTextContents()).toEqual(['Star', 'Two']);
  await expect(sticker(page, 'Two')).toBeFocused();
});

for (const { failure, rejects } of [
  { failure: 'main answers with an error', rejects: false },
  { failure: 'the call itself fails', rejects: true },
]) {
  test(`shows an element again when it could not be removed because ${failure}`, async () => {
    const { app, page } = await launchWith(JSON.stringify({ version: 1, elements: [savedStar] }));
    await app.evaluate(({ ipcMain }, fails) => {
      ipcMain.removeHandler('elements:remove');
      ipcMain.handle('elements:remove', () => {
        if (fails) throw new Error('The disk is full');
        return { ok: false, error: { code: 'internal', message: 'The disk is full' } };
      });
    }, rejects);
    await open(page, 'Stickers');
    await sticker(page, 'Star').focus();
    await removeByKeys(page);
    await expect(page.getByTestId('notice')).toHaveText('“Star” could not be removed. Please try again.');
    await expect(stickerNames(page)).toHaveText(['Star']);
  });
}

test('shows an element whose object is gone as missing, places none of it, and can remove it', async () => {
  const { page } = await launchWith(JSON.stringify({ version: 1, elements: [savedObject, savedStar] }));
  await open(page, 'Stickers');
  const missing = sticker(page, 'Missing Old cup');
  await expect(missing).toHaveAttribute('aria-disabled', 'true');
  await expect(missing).toHaveAccessibleDescription('A missing element uses an object that this app does not have any more, so it cannot be placed.');
  await missing.press('Enter');
  await missing.click({ force: true });
  expect(await layers(page)).toEqual([]);
  await missing.press('Delete');
  await page.getByRole('dialog').getByRole('button', { name: 'Remove element' }).click();
  await expect(stickerNames(page)).toHaveText(['Star']);
});

test('gives a badge from a project in another language a text in the language of this one', async () => {
  const badge = { ...savedStar, kind: undefined, fill: undefined, name: 'Rang', type: 'badge', badgeType: 'rank', value: { fr: 'n° 1' }, label: { fr: 'en jeux' }, colours: { background: '#3D5AFE', foreground: '#FFFFFF' }, variant: 'filled' };
  const { page } = await launchWith(JSON.stringify({ version: 1, elements: [badge] }));
  await open(page, 'Stickers');
  await oneStep(page, () => sticker(page, 'Rang').click());
  expect(await last(page, 'badge')).toMatchObject({ value: { fr: 'n° 1', en: 'n° 1' }, label: { en: 'en jeux' } });
});

test('leaves out a saved element that breaks a rule and says so', async () => {
  const { page } = await launchWith(JSON.stringify({ version: 1, elements: [{ ...savedStar, script: 'alert(1)' }, savedStar] }));
  await open(page, 'Stickers');
  await expect(stickerNames(page)).toHaveText(['Star']);
  await expect(panel(page)).toContainText('1 saved element could not be read and is not shown.');
});

test('says that the file of saved elements cannot be read, and never writes over it', async () => {
  const content = '{ "version": 1, "elements": [';
  const { page, file } = await launchWith(content);
  await open(page, 'Shapes');
  await button(page, 'Star').click();
  await button(page, 'Save as my element').click();
  await expect(page.getByTestId('notice')).toHaveText('Nothing was saved, because the file of your elements cannot be read.');
  await open(page, 'Stickers');
  await expect(panel(page)).toContainText('cannot be read. It is left as it is');
  await expect(stickers(page)).toHaveCount(0);
  expect(await readFile(file, 'utf8')).toBe(content);
});

test('says that Stickers is full when it holds the most elements it can', async () => {
  const elements = Array.from({ length: 100 }, (_, index) => ({ ...savedStar, id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}` }));
  const { page } = await launchWith(JSON.stringify({ version: 1, elements }));
  await open(page, 'Shapes');
  await button(page, 'Star').click();
  await button(page, 'Save as my element').click();
  await expect(page.getByTestId('notice')).toHaveText('Stickers holds the most elements it can, so nothing was saved. Remove one first.');
  await open(page, 'Stickers');
  await expect(stickerNames(page)).toHaveCount(100);
});

for (const { name, args } of [
  { name: 'as the system draws it', args: [] },
  { name: 'at one pixel per point with scrollbars that take width', args: ['--force-device-scale-factor=1', ...wideScrollbars] },
]) {
  test(`ends a long one-word name in Stickers in an ellipsis and keeps it whole as the title, ${name}`, async () => {
    const long = 'Donaudampfschifffahrtsgesellschaft';
    // Enough to scroll.
    const elements = Array.from({ length: 30 }, (_, index) => ({ ...savedStar, id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, name: index === 0 ? long : 'Star' }));
    const { page } = await launchWith(JSON.stringify({ version: 1, elements }), args);
    await open(page, 'Stickers');
    await expect(sticker(page, long)).toHaveAttribute('title', long);
    const label = stickerNames(page).first();
    await expect(label).toHaveText(long);
    await settle(page);
    const [box, tile] = [await label.boundingBox(), await sticker(page, long).boundingBox()];
    if (!box || !tile) throw new Error('no tile');
    expect(box.x).toBeGreaterThanOrEqual(tile.x);
    expect(box.x + box.width).toBeLessThanOrEqual(tile.x + tile.width);
    // Only the picture shows whether the ellipsis is drawn: without one it is the same as a name cut hard.
    const drawn = await label.screenshot();
    await label.evaluate((node) => { node.style.textOverflow = 'clip'; });
    expect(drawn.equals(await label.screenshot())).toBe(false);
  });
}
