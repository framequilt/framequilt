import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { BadgeLayer, ElementLayer, Layer, Project, ShapeLayer } from '../../src/shared/model/types';
import { pauseClock } from './clock';
import { holdKey } from './keys';
import { close, editorStore, launch, type Launched } from './launch';
import { settle, zoomSettled } from './settle';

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
  await expect.poll(() => picture(page)).toBe(shown);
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
  await expect.poll(() => picture(page, 1)).toBe(empty);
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

// Scrollbars that take width show on macOS only when asked for; elsewhere they are always so.
const wideScrollbars = process.platform === 'darwin' ? ['-AppleShowScrollBars', 'Always'] : [];
for (const { name, args, area, content } of [
  { name: 'a 1100 by 700 window', args: [], area: undefined, content: undefined },
  { name: 'a page of 1084 by 655 at one pixel per point with scrollbars that take width', args: ['--force-device-scale-factor=1', ...wideScrollbars], area: undefined, content: { width: 1084, height: 655 } },
  { name: 'a 1024 by 768 work area at one pixel per point with scrollbars that take width', args: ['--force-device-scale-factor=1', ...wideScrollbars], area: '0,0,1024,768', content: undefined },
]) {
  test(`fits the section without overflow at ${name}, in dark and light`, async () => {
    launched = await launch(args, undefined, area === undefined ? {} : { preload: join(import.meta.dirname, 'work-area.js'), env: { FRAMEQUILT_WORK_AREA: area } });
    const { app, page } = launched;
    if (area === undefined) {
      await app.evaluate(({ BrowserWindow }, size) => {
        const [window] = BrowserWindow.getAllWindows();
        window?.setSize(1100, 700);
        if (!size) return;
        // The smallest window has a page of this size where the frame is wider than on this system.
        window?.setMinimumSize(1, 1);
        window?.setContentSize(size.width, size.height);
      }, content);
      if (content) await expect.poll(() => page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))).toEqual(content);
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
      if (section === 'Objects') await button(page, 'Tint').click();
      await check(`${section}, one selected`);
      if (section === 'Objects' && area === undefined) {
        const share = await panel(page).evaluate((node) => (node.querySelector('.object-actions')?.getBoundingClientRect().height ?? Infinity) / node.clientHeight);
        expect(share, 'share of the section under the bar').toBeLessThan(0.25);
      }
    }
    await button(page, 'Replace').click();
    await check('replacing');
    await search(page).fill('an object that no pack could ever hold by any name');
    await check('nothing found');
    await open(page, 'Stickers');
    await check('Stickers');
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
  await expect.poll(() => picture(page)).toBe(released);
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
  await expect.poll(shown).toBe(plain);
});
