import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Layer, TextLayer } from '../../src/shared/model/types';
import { pauseClock } from './clock';
import { holdKey } from './keys';
import { close, editorStore, launch, type Launched, root } from './launch';
import { settle } from './settle';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const section = (page: Page) => page.getByRole('tabpanel', { name: 'Text' });
const list = (page: Page) => section(page).getByRole('tree');
const row = (page: Page, label: string) => list(page).getByRole('treeitem', { name: new RegExp(`^${label}`) });
const wording = (page: Page) => section(page).getByRole('textbox', { name: 'Wording' });
const undo = (page: Page) => page.getByRole('button', { name: /^Undo/ });
const redo = (page: Page) => page.getByRole('button', { name: /^Redo/ });
const renders = (page: Page) => page.locator('[role="option"][aria-current="true"] canvas').getAttribute('data-renders');
const fontTrigger = (page: Page) => section(page).getByRole('button', { name: /^Font: / });
const fontPopover = (page: Page) => page.getByRole('dialog', { name: 'Font' });
const shots = join(root, 'test-results/text-shots');
const caveat = join(root, 'src/renderer/assets/fonts/caveat/caveat-latin-wght-normal.woff2');

const layers = async (page: Page): Promise<Layer[]> => (await editorStore(page)).evaluate((store) => store.getState().project.slides[0]?.layers ?? []);
const texts = async (page: Page): Promise<TextLayer[]> => (await layers(page)).filter((layer): layer is TextLayer => layer.type === 'text');
const firstText = async (page: Page): Promise<TextLayer> => {
  const [text] = await texts(page);
  if (!text) throw new Error('no text layer');
  return text;
};

const openText = (page: Page) => page.getByRole('tab', { name: 'Text' }).click();
const addText = async (page: Page) => {
  await openText(page);
  await section(page).getByRole('button', { name: 'Add text' }).click();
  await expect(wording(page)).toBeFocused();
};

/** Sets fields of the text layers through the store, as an earlier edit would have. */
const patchTexts = async (page: Page, patch: Partial<TextLayer>) => {
  await (await editorStore(page)).evaluate((store, fields) => {
    const ids = (store.getState().project.slides[0]?.layers ?? []).filter((layer) => layer.type === 'text').map((layer) => layer.id);
    store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { type: 'text', ...fields } });
  }, patch);
};

const setWording = async (page: Page, text: string) => {
  await wording(page).fill(text);
};

test('adds a text centred in the safe area, selected, with its wording selected in the focused editor, as one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await openText(page);
  await expect(section(page).getByText('No text yet')).toBeVisible();
  await section(page).getByRole('button', { name: 'Add text' }).click();
  await expect(wording(page)).toBeFocused();
  const selected = await wording(page).evaluate((field) => field instanceof HTMLTextAreaElement && field.selectionStart === 0 && field.selectionEnd === field.value.length);
  expect(selected).toBe(true);
  await expect(wording(page)).toHaveValue('Say what your app does best');
  const state = await (await editorStore(page)).evaluate((store) => store.getState());
  const text = state.project.slides[0]?.layers[0];
  expect(state.selection).toEqual([text?.id]);
  const design = state.project.sizeGroups[0]?.designSpace ?? { width: 0, height: 0 };
  expect(Math.abs((text?.x ?? 0) * 2 + (text?.w ?? 0) - design.width)).toBeLessThanOrEqual(2);
  await expect(row(page, 'Say what your app does best')).toHaveAttribute('aria-selected', 'true');
  await expect(undo(page)).toHaveAccessibleName('Undo Add layer');
  await undo(page).click();
  expect(await texts(page)).toEqual([]);
});

test('places each added text at its own position, so three adds give three places', async () => {
  launched = await launch();
  const { page } = launched;
  for (let count = 0; count < 3; count += 1) await addText(page);
  const places = new Set((await texts(page)).map((layer) => `${String(layer.x)},${String(layer.y)}`));
  expect(places.size).toBe(3);
});

test('keeps focus on the list when a row is selected by pointer or keys after Add text, so typing changes no wording', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await setWording(page, 'First');
  await section(page).getByRole('button', { name: 'Add text' }).click();
  await setWording(page, 'Second');
  const wordings = async () => (await texts(page)).map((layer) => layer.content['en']);
  await row(page, 'First').click();
  await expect(row(page, 'First')).toBeFocused();
  await page.keyboard.type('x');
  await page.keyboard.press('ArrowUp');
  await expect(row(page, 'Second')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(row(page, 'Second')).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'Second')).toBeFocused();
  await page.keyboard.type('y');
  await row(page, 'First').click({ modifiers: ['Shift'] });
  await row(page, 'First').click();
  await expect(row(page, 'First')).toBeFocused();
  expect(await wordings()).toEqual(['First', 'Second']);
  await section(page).getByRole('button', { name: 'Add text' }).click();
  await expect(wording(page)).toBeFocused();
  expect(await wording(page).evaluate((field) => field instanceof HTMLTextAreaElement && field.selectionStart === 0 && field.selectionEnd === field.value.length)).toBe(true);
});

const wordingSelected = (page: Page) =>
  wording(page).evaluate((field) => field instanceof HTMLTextAreaElement && field.selectionStart === 0 && field.selectionEnd === field.value.length);

test('opens the wording of a row for editing with Enter or a double click, and tells a keyboard user about Enter', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await setWording(page, 'First');
  await section(page).getByRole('button', { name: 'Add text' }).click();
  await setWording(page, 'Second');
  await expect(list(page)).toHaveAccessibleDescription(/Enter/);
  await row(page, 'First').click();
  await expect(row(page, 'First')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(wording(page)).toBeFocused();
  await expect(wording(page)).toHaveValue('First');
  expect(await wordingSelected(page)).toBe(true);
  await row(page, 'Second').dblclick();
  await expect(wording(page)).toBeFocused();
  await expect(wording(page)).toHaveValue('Second');
  expect(await wordingSelected(page)).toBe(true);
});

test('returns focus from the wording field to the row of its text on Escape', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await page.keyboard.press('Escape');
  await expect(row(page, 'Say what your app does best')).toBeFocused();
});

/** Fills the first slide up to the layer limit with small shapes. */
const fillSlide = async (page: Page) => {
  await (await editorStore(page)).evaluate((store) => {
    const shape = { type: 'shape', kind: 'rect', id: 'x', name: 'Card', x: 0, y: 0, w: 10, h: 10, rotation: 0, opacity: 1, locked: false, hidden: false } as const;
    while ((store.getState().project.slides[0]?.layers.length ?? 500) < 500) store.dispatch({ type: 'addLayer', layer: shape });
  });
};

test('moves no focus and says why when Add text is refused because the slide is full', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await setWording(page, 'Keep');
  await fillSlide(page);
  await row(page, 'Keep').click();
  const add = section(page).getByRole('button', { name: 'Add text' });
  await add.click();
  await expect(section(page).getByRole('status')).toHaveText('This slide holds the most layers it can, so no text was added.');
  await expect(add).toBeFocused();
  await page.keyboard.type('z');
  expect((await texts(page)).map((layer) => layer.content['en'])).toEqual(['Keep']);
});

test('keeps the refusal text in place and says it again through the live region when Add text is refused a second time', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await fillSlide(page);
  const status = section(page).getByRole('status');
  const region = page.getByTestId('announcement');
  const watch = (target: Element, text: string) => {
    const element = target as HTMLElement;
    let last = '';
    element.dataset['said'] = '0';
    element.dataset['emptied'] = 'no';
    new MutationObserver(() => {
      const now = element.textContent;
      if (now === '') element.dataset['emptied'] = 'yes';
      if (now !== last && now.includes(text)) element.dataset['said'] = String(Number(element.dataset['said']) + 1);
      last = now;
    }).observe(element, { childList: true, characterData: true, subtree: true });
  };
  const add = section(page).getByRole('button', { name: 'Add text' });
  await add.click();
  await expect(status).toHaveText('This slide holds the most layers it can, so no text was added.');
  const box = await status.boundingBox();
  await status.evaluate(watch, 'no text was added');
  await region.evaluate(watch, 'no text was added');
  await add.click();
  await expect(region).toHaveAttribute('data-said', '1');
  await expect(status).toHaveAttribute('data-emptied', 'no');
  await expect(status).toHaveAttribute('data-said', '0');
  expect(await status.boundingBox()).toEqual(box);
});

test('keeps focus on Move up or Move down when it reaches the end of the list', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await setWording(page, 'First');
  await section(page).getByRole('button', { name: 'Add text' }).click();
  await setWording(page, 'Second');
  await row(page, 'First').click();
  const up = section(page).getByRole('button', { name: 'Move up' });
  const down = section(page).getByRole('button', { name: 'Move down' });
  await up.focus();
  await holdKey(page, 'Enter');
  await expect(up).toBeDisabled();
  await expect(up).toBeFocused();
  await expect(list(page).getByRole('treeitem')).toHaveText(['First', 'Second']);
  await down.focus();
  await holdKey(page, 'Enter');
  await expect(down).toBeDisabled();
  await expect(down).toBeFocused();
  await expect(list(page).getByRole('treeitem')).toHaveText(['Second', 'First']);
});

test('keeps focus on a move button that undo or redo disables, also when it then belongs to another text', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await setWording(page, 'First');
  await section(page).getByRole('button', { name: 'Add text' }).click();
  await setWording(page, 'Second');
  await row(page, 'First').click();
  const up = section(page).getByRole('button', { name: 'Move up' });
  const down = section(page).getByRole('button', { name: 'Move down' });
  await up.click();
  await expect(up).toBeFocused();
  await down.focus();
  await page.keyboard.press(`${mod}+z`);
  await expect(down).toBeDisabled();
  await expect(down).toBeFocused();
  await up.focus();
  await page.keyboard.press(`${mod}+Shift+z`);
  await expect(up).toBeDisabled();
  await expect(up).toBeFocused();
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  await expect(list(page).getByRole('treeitem')).toHaveCount(2);
  await up.focus();
  await page.keyboard.press(`${mod}+z`);
  await expect(list(page).getByRole('treeitem')).toHaveCount(1);
  await expect(up).toBeDisabled();
  await expect(up).toBeFocused();
});

test('shows the edit hint under the list once the list has a text', async () => {
  launched = await launch();
  const { page } = launched;
  await openText(page);
  const hint = section(page).getByText('Press Enter or double-click a text to edit its wording.');
  await expect(hint).toBeHidden();
  await section(page).getByRole('button', { name: 'Add text' }).click();
  await expect(hint).toBeVisible();
  expect((await hint.boundingBox())?.height ?? 0).toBeGreaterThan(10);
  await expect(list(page)).toHaveAccessibleDescription('Press Enter or double-click a text to edit its wording.');
  expect(await section(page).ariaSnapshot()).not.toContain('Press Enter');
});

test('types wording with marks, redraws the slide, keeps a typing run as one undo step, and steps the history from the field', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await expect.poll(() => renders(page)).not.toBeNull();
  const before = Number(await renders(page));
  await page.keyboard.type('Plan *your* week');
  expect((await firstText(page)).content).toEqual({ en: 'Plan *your* week' });
  await expect.poll(async () => Number(await renders(page))).toBeGreaterThan(before);
  await expect(row(page, 'Plan your week')).toBeVisible();
  await expect(undo(page)).toHaveAccessibleName('Undo Edit text');
  await page.keyboard.press(`${mod}+z`);
  await expect(wording(page)).toHaveValue('Say what your app does best');
  await expect(wording(page)).toBeFocused();
  await page.keyboard.press(`${mod}+Shift+z`);
  await expect(wording(page)).toHaveValue('Plan *your* week');
  await undo(page).click();
  await expect(undo(page)).toHaveAccessibleName('Undo Add layer');
  await redo(page).click();
  await expect(wording(page)).toHaveValue('Plan *your* week');
});

test('counts unclosed marks and a limit of one line in the right form', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  const note = section(page).locator('#text-unclosed');
  for (const [text, said] of [
    ['a *b', 'The * at character 3 has no closing * on its line, so it shows as typed.'],
    ['a *b\nc *d', 'The * at character 3 and 1 more mark have no closing mark on their line, so they show as typed.'],
    ['a *b\nc *d\ne *f', 'The * at character 3 and 2 more marks have no closing mark on their line, so they show as typed.'],
  ] as const) {
    await setWording(page, text);
    await expect(note).toHaveText(said);
  }
  const limit = section(page).getByRole('spinbutton', { name: 'Max lines' });
  for (const [value, said] of [['1', '1 line'], ['2', '2 lines'], ['0', '0 lines']] as const) {
    await limit.fill(value);
    await limit.press('Enter');
    await expect(limit).toHaveAttribute('aria-valuetext', said);
  }
});

test('wraps and unwraps the selected words as highlight and accent by button and by key', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await setWording(page, 'Plan your week');
  const selectWord = async () => {
    await wording(page).evaluate((field) => {
      (field as HTMLTextAreaElement).setSelectionRange(5, 9);
    });
  };
  await selectWord();
  await section(page).getByRole('button', { name: 'Highlight', exact: true }).click();
  await expect(wording(page)).toHaveValue('Plan *your* week');
  await expect(wording(page)).toBeFocused();
  await expect(undo(page)).toHaveAccessibleName('Undo Highlight');
  await page.keyboard.press(`${mod}+b`);
  await expect(wording(page)).toHaveValue('Plan your week');
  await selectWord();
  await page.keyboard.press(`${mod}+i`);
  await expect(wording(page)).toHaveValue('Plan _your_ week');
  await section(page).getByRole('button', { name: 'Accent', exact: true }).click();
  await expect(wording(page)).toHaveValue('Plan your week');
  await undo(page).click();
  expect((await firstText(page)).content['en']).toBe('Plan _your_ week');
});

test('reports a mark that is not closed under the field, and keeps and draws the text as typed', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await setWording(page, 'Save *time today');
  await expect(section(page).getByRole('status').filter({ hasText: 'The * at character 6 has no closing *' })).toBeVisible();
  expect((await firstText(page)).content['en']).toBe('Save *time today');
  await page.keyboard.type('*');
  await expect(section(page).getByText(/has no closing/)).toBeHidden();
});

test('changes each type control as one undo step that redo brings back', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  const spin = (name: string) => section(page).getByRole('spinbutton', { name, exact: true });
  const typeInto = async (name: string, value: string) => {
    await spin(name).fill(value);
    await spin(name).press('Enter');
  };
  const steps: [string, () => Promise<void>, (layer: TextLayer) => unknown, unknown][] = [
    ['size', () => typeInto('Size', '150'), (layer) => layer.size, 150],
    ['line height', () => typeInto('Line height', '1.4'), (layer) => layer.lineHeight, 1.4],
    ['letter spacing at its low end', () => typeInto('Letter spacing', '-1'), (layer) => layer.letterSpacing, -0.05],
    ['letter spacing at its high end', () => typeInto('Letter spacing', '0.2'), (layer) => layer.letterSpacing, 0.2],
    ['weight', () => section(page).getByRole('combobox', { name: 'Weight' }).selectOption('300').then(() => undefined), (layer) => layer.weight, 300],
    ['alignment', () => section(page).getByRole('button', { name: /^End/ }).click(), (layer) => layer.align, 'end'],
    ['auto-fit', () => section(page).getByRole('button', { name: 'Auto-fit' }).click(), (layer) => layer.autoFit, false],
    ['uppercase', () => section(page).getByRole('button', { name: 'Uppercase' }).click(), (layer) => layer.uppercase, true],
    ['max lines', () => typeInto('Max lines', '2'), (layer) => layer.maxLines, 2],
    ['outline width', () => typeInto('Outline width', '6'), (layer) => layer.outline, { colour: '#000000', width: 6 }],
    ['shadow', () => section(page).getByRole('button', { name: 'Shadow', exact: true }).click(), (layer) => layer.shadow?.blur, 40],
    ['shadow blur', () => typeInto('Shadow blur', '12'), (layer) => layer.shadow?.blur, 12],
  ];
  for (const [name, act, read, expected] of steps) {
    const before = read(await firstText(page));
    await act();
    expect(read(await firstText(page)), name).toEqual(expected);
    await undo(page).click();
    expect(read(await firstText(page)), `${name} after undo`).toEqual(before);
    await redo(page).click();
    expect(read(await firstText(page)), `${name} after redo`).toEqual(expected);
  }
  for (const [name, key] of [['Text', 'base'], ['Highlight', 'highlight'], ['Accent', 'accent']] as const) {
    await section(page).getByRole('button', { name: new RegExp(`^${name}: #`) }).click();
    const hex = page.getByRole('dialog', { name }).getByRole('textbox', { name: 'Hex' });
    await hex.fill('2f6eda');
    await hex.press('Enter');
    await page.keyboard.press('Escape');
    expect((await firstText(page)).colours[key]).toBe('#2F6EDA');
    await undo(page).click();
    expect((await firstText(page)).colours[key]).not.toBe('#2F6EDA');
    await redo(page).click();
    expect((await firstText(page)).colours[key]).toBe('#2F6EDA');
  }
  await fontTrigger(page).click();
  await fontPopover(page).getByRole('combobox', { name: 'Search fonts' }).fill('bebas');
  await page.keyboard.press('Enter');
  expect(await firstText(page)).toMatchObject({ fontId: 'bebas-neue', weight: 400 });
  await expect(section(page).getByRole('combobox', { name: 'Weight' }).getByRole('option')).toHaveText(['Regular 400']);
  await undo(page).click();
  expect(await firstText(page)).toMatchObject({ fontId: 'inter', weight: 300 });
});

test('shows shared values and Mixed for several texts, keeps the editor read-only, and changes them all in one step', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await setWording(page, 'First');
  await section(page).getByRole('button', { name: 'Add text' }).click();
  await setWording(page, 'Second');
  await (await editorStore(page)).evaluate((store) => {
    const [first] = store.getState().project.slides[0]?.layers ?? [];
    if (first) store.dispatch({ type: 'setLayerProps', layerIds: [first.id], patch: { type: 'text', size: 80 } });
  });
  // The new text is selected by the Add button, so Shift extends from it without a click first.
  await row(page, 'First').click({ modifiers: ['Shift'] });
  await expect(wording(page)).toHaveJSProperty('readOnly', true);
  await expect(section(page).getByText('2 texts are selected.', { exact: false })).toBeVisible();
  await expect(section(page).getByRole('spinbutton', { name: 'Size', exact: true })).toHaveAttribute('aria-valuetext', 'Mixed');
  await expect(section(page).getByRole('spinbutton', { name: 'Line height', exact: true })).toHaveAttribute('aria-valuetext', '1.15 ×');
  await section(page).getByRole('button', { name: 'Uppercase' }).click();
  expect((await texts(page)).map((layer) => layer.uppercase)).toEqual([true, true]);
  await undo(page).click();
  expect((await texts(page)).map((layer) => layer.uppercase ?? false)).toEqual([false, false]);
});

test('reorders texts by drag and by keys, moving only the text layers among their own slots', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await setWording(page, 'Alpha');
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await openText(page);
  await section(page).getByRole('button', { name: 'Add text' }).click();
  await setWording(page, 'Beta');
  const order = async () => (await layers(page)).map((layer) => (layer.type === 'text' ? layer.content['en'] : layer.type));
  expect(await order()).toEqual(['Alpha', 'shape', 'Beta']);
  const a = await row(page, 'Beta').boundingBox();
  const b = await row(page, 'Alpha').boundingBox();
  if (!a || !b) throw new Error('no row');
  await page.mouse.move(a.x + 40, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y + a.height / 2 + 8, { steps: 2 });
  await page.mouse.move(b.x + 40, b.y + b.height * 0.9, { steps: 4 });
  await expect(row(page, 'Alpha')).toHaveAttribute('data-drop', 'below');
  await page.mouse.up();
  expect(await order()).toEqual(['Beta', 'shape', 'Alpha']);
  await expect(undo(page)).toHaveAccessibleName('Undo Reorder');
  await row(page, 'Alpha').focus();
  await page.keyboard.press('Alt+ArrowDown');
  expect(await order()).toEqual(['Alpha', 'shape', 'Beta']);
  await expect(row(page, 'Alpha')).toBeFocused();
  await expect(list(page).getByRole('treeitem')).toHaveText(['Beta', 'Alpha']);
  await page.keyboard.press('ArrowUp');
  await expect(row(page, 'Beta')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(row(page, 'Beta')).toHaveAttribute('aria-selected', 'true');
  await section(page).getByRole('button', { name: 'Move down' }).click();
  expect(await order()).toEqual(['Beta', 'shape', 'Alpha']);
});

test('leaves focus on the row that a key reaches right after a reorder by keys', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await setWording(page, 'Alpha');
  await section(page).getByRole('button', { name: 'Add text' }).click();
  await setWording(page, 'Beta');
  await row(page, 'Alpha').focus();
  // No frame of the page runs between the keys, nor before the clock moves on.
  await pauseClock(page);
  await page.keyboard.press('Alt+ArrowUp');
  await expect(list(page).getByRole('treeitem')).toHaveText(['Alpha', 'Beta']);
  await expect(row(page, 'Alpha')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(row(page, 'Beta')).toBeFocused();
  await page.clock.runFor(1000);
  await expect(row(page, 'Beta')).toBeFocused();
  await expect(list(page).locator('[role="treeitem"][tabindex="0"]')).toHaveText(['Beta']);
});

test('deletes the text of the focused row, not the selected layer, and gives the focus to the next, the previous, then Add text', async () => {
  launched = await launch();
  const { page } = launched;
  for (const name of ['Alpha', 'Beta', 'Gamma']) {
    await addText(page);
    await setWording(page, name);
  }
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await openText(page);
  await expect(list(page).getByRole('treeitem')).toHaveText(['Gamma', 'Beta', 'Alpha']);
  await row(page, 'Beta').focus();
  await pauseClock(page);
  await page.keyboard.press('Delete');
  await expect(list(page).getByRole('treeitem')).toHaveText(['Gamma', 'Alpha']);
  await expect(row(page, 'Alpha')).toBeFocused();
  await expect(list(page).locator('[role="treeitem"][tabindex="0"]')).toHaveText(['Alpha']);
  await page.keyboard.press('Delete');
  await expect(row(page, 'Gamma')).toBeFocused();
  await page.keyboard.press('Delete');
  const add = section(page).getByRole('button', { name: 'Add text' });
  await expect(add).toBeFocused();
  for (const key of ['Delete', 'Backspace', 'ArrowLeft']) await page.keyboard.press(key);
  expect((await layers(page)).map((layer) => layer.type)).toEqual(['shape']);
});

test('keeps the focus in the section when an undo in the wording field takes its text away, and when Turn on auto-fit goes', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await page.keyboard.press(`${mod}+z`);
  await expect(section(page).getByRole('button', { name: 'Add text' })).toBeFocused();
  await addText(page);
  await patchTexts(page, { autoFit: false });
  await setWording(page, 'A headline far too long for its box, running on and on across many lines until it spills out');
  await section(page).getByRole('button', { name: 'Turn on auto-fit' }).focus();
  await holdKey(page, 'Enter');
  for (const key of ['Enter', 'Enter', 'Space', 'Delete', 'Backspace']) await page.keyboard.press(key);
  await expect(section(page)).toBeFocused();
  expect(await texts(page)).toHaveLength(1);
  expect(await firstText(page)).toMatchObject({ autoFit: true, content: { en: 'A headline far too long for its box, running on and on across many lines until it spills out' } });
});

test('gives the focus to the row beside a text that an undo from its wording field takes away, and leaves it on a control that stays', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await setWording(page, 'Alpha');
  const add = async () => {
    await section(page).getByRole('button', { name: 'Add text' }).click();
    await expect(list(page).getByRole('treeitem')).toHaveCount(2);
  };
  await add();
  await expect(wording(page)).toBeFocused();
  await page.keyboard.press(`${mod}+z`);
  await expect(list(page).getByRole('treeitem')).toHaveText(['Alpha']);
  await expect(row(page, 'Alpha')).toBeFocused();
  await add();
  await fontTrigger(page).focus();
  await page.keyboard.press(`${mod}+z`);
  await expect(list(page).getByRole('treeitem')).toHaveText(['Alpha']);
  await expect(fontTrigger(page)).toBeFocused();
  // An undo that leaves the text there leaves the focus in the field.
  await wording(page).focus();
  await wording(page).pressSequentially('!');
  await page.keyboard.press(`${mod}+z`);
  await expect(wording(page)).toHaveValue('Alpha');
  await expect(wording(page)).toBeFocused();
});

const moveUp = (page: Page) => section(page).getByRole('button', { name: 'Move up' });
const weight = (page: Page) => section(page).getByRole('combobox', { name: 'Weight' });
const canvasPoint = async (page: Page, x: number, y: number) => {
  const box = await page.locator('[role="option"][aria-current="true"] canvas').boundingBox();
  if (!box) throw new Error('no slide');
  await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
};

// Each of these takes away or disables the focused control without removing its text.
for (const { name, from, act } of [
  { name: 'Escape on Move up', from: moveUp, act: (page) => page.keyboard.press('Escape') },
  { name: 'Escape on Move down', from: (page) => section(page).getByRole('button', { name: 'Move down' }), act: (page) => page.keyboard.press('Escape') },
  { name: 'Select All on Move up', from: moveUp, act: (page) => page.keyboard.press(`${mod}+a`) },
  { name: 'a pasted shape on Move up', from: moveUp, act: (page) => page.keyboard.press(`${mod}+v`) },
  { name: 'Escape on a type control', from: weight, act: (page) => page.keyboard.press('Escape') },
  { name: 'Select All with another font on the weight', from: weight, act: (page) => page.keyboard.press(`${mod}+a`) },
  { name: 'Deselect in the application menu on Move up', from: moveUp, act: async () => {
    await launched?.app.evaluate(({ Menu }) => { Menu.getApplicationMenu()?.getMenuItemById('edit.deselect')?.click(); });
  } },
] satisfies { name: string; from: (page: Page) => Locator; act: (page: Page) => Promise<void> }[]) {
  test(`gives the focus to the row of the text after ${name}`, async () => {
    launched = await launch();
    const { page } = launched;
    for (const label of ['Alpha', 'Beta', 'Gamma']) {
      await addText(page);
      await setWording(page, label);
    }
    await (await editorStore(page)).evaluate((store) => {
      const first = store.getState().project.slides[0]?.layers[0];
      if (first) store.dispatch({ type: 'setLayerProps', layerIds: [first.id], patch: { type: 'text', fontId: 'caveat' } });
    });
    await page.getByRole('tab', { name: 'Elements' }).click();
    await page.getByRole('button', { name: 'Rectangle' }).click();
    await page.keyboard.press(`${mod}+c`);
    await openText(page);
    await row(page, 'Beta').click();
    await from(page).focus();
    await act(page);
    await expect(row(page, 'Beta')).toBeFocused();
  });
}

test('keeps the focus on Move up when Duplicate selects the copy, and gives it to Add text when another slide is shown', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await moveUp(page).focus();
  await page.keyboard.press(`${mod}+d`);
  await expect(list(page).getByRole('treeitem')).toHaveCount(2);
  await expect(moveUp(page)).toBeFocused();
  await (await editorStore(page)).evaluate((store) => { store.dispatch({ type: 'addSlide', name: 'Slide 2' }); });
  await expect(list(page)).toBeHidden();
  await expect(section(page).getByRole('button', { name: 'Add text' })).toBeFocused();
});

test('gives the focus to what was used when another slide or size takes the focused button away', async () => {
  launched = await launch();
  const { page } = launched;
  await (await editorStore(page)).evaluate((store) => {
    const phone = store.getState().project.sizeGroups[0];
    if (!phone) return;
    store.dispatch({ type: 'addSlide', name: 'Slide 2' });
    store.dispatch({ type: 'addSizeGroup', group: { label: 'Tablet', designSpace: phone.designSpace, targetSizeIds: phone.targetSizeIds }, slideName: 'Tablet 1' });
    store.dispatch({ type: 'setSizeGroup', groupId: phone.id });
    store.dispatch({ type: 'setCurrentSlide', slideId: store.getState().project.slides[0]?.id ?? '' });
  });
  await addText(page);
  await moveUp(page).focus();
  await page.getByTestId('slide-caption').nth(1).click();
  await expect(moveUp(page)).toHaveCount(0);
  await expect(page.getByRole('listbox', { name: 'Slides' }).getByRole('option').nth(1)).toBeFocused();

  await addText(page);
  await moveUp(page).focus();
  const size = page.getByRole('button', { name: /^Size group:/ });
  await size.click();
  await page.getByRole('menuitemradio', { name: 'Tablet' }).click();
  await expect(moveUp(page)).toHaveCount(0);
  await expect(size).toHaveAccessibleName('Size group: Tablet');
  await expect(size).toBeFocused();
});

test('gives the focus to the slide after a click there takes the focused button away, so Delete removes the clicked layer', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Elements' }).click();
  await page.getByRole('button', { name: 'Rectangle' }).click();
  await addText(page);
  await moveUp(page).focus();
  const slide = page.getByRole('listbox', { name: 'Slides' }).getByRole('option').first();
  await canvasPoint(page, 0.02, 0.02);
  await expect(moveUp(page)).toHaveCount(0);
  await expect(slide).toBeFocused();
  await canvasPoint(page, 0.5, 0.5);
  await expect(slide).toBeFocused();
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await layers(page)).length).toBe(1);
});

test('deletes one text for one held key', async () => {
  launched = await launch();
  const { page } = launched;
  for (const name of ['Alpha', 'Beta', 'Gamma']) {
    await addText(page);
    await setWording(page, name);
  }
  await row(page, 'Gamma').focus();
  await holdKey(page, 'Delete');
  await expect(list(page).getByRole('treeitem')).toHaveText(['Beta', 'Alpha']);
  await expect(row(page, 'Beta')).toBeFocused();
});

test('imports a font, lists it under Your fonts, applies it in one step and draws with it; the same file twice is one font', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await fontTrigger(page).click();
  const bytes = await readFile(caveat);
  await fontPopover(page).getByTestId('import-font').setInputFiles({ name: 'Hand Note.woff2', mimeType: 'font/woff2', buffer: bytes });
  const yours = fontPopover(page).getByRole('group', { name: 'Your fonts' });
  await expect(yours.getByRole('option')).toHaveText(['Hand Note']);
  await expect(undo(page)).toHaveAccessibleName('Undo Add font');
  await fontPopover(page).getByTestId('import-font').setInputFiles({ name: 'Copy.woff2', mimeType: 'font/woff2', buffer: bytes });
  await expect(page.getByTestId('announcement')).toContainText('was already');
  await expect(yours.getByRole('option')).toHaveText(['Hand Note']);
  const assets = await (await editorStore(page)).evaluate((store) => store.getState().project.assets);
  expect(assets).toEqual([{ sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown, ext: 'woff2', kind: 'font', name: 'Hand Note.woff2' }]);
  const before = Number(await renders(page));
  await yours.getByRole('option', { name: 'Hand Note' }).click();
  const fontId = `user-${assets[0]?.sha256 ?? ''}`;
  expect((await firstText(page)).fontId).toBe(fontId);
  await expect(fontTrigger(page)).toHaveAccessibleName('Font: Hand Note');
  await expect(section(page).getByText('An imported font has one face')).toBeVisible();
  await expect.poll(async () => Number(await renders(page))).toBeGreaterThan(before);
  expect(await page.evaluate((family) => document.fonts.check(`700 40px "${family}"`), fontId)).toBe(true);
  await expect(page.getByRole('button', { name: /warning/ })).toBeHidden();
});

test('refuses hostile font files with their names and reasons, without a crash or a change', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await fontTrigger(page).click();
  const bytes = await readFile(caveat);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  await fontPopover(page)
    .getByTestId('import-font')
    .setInputFiles([
      { name: 'cut.woff2', mimeType: 'font/woff2', buffer: bytes.subarray(0, Math.floor(bytes.length / 2)) },
      { name: 'picture.ttf', mimeType: 'font/ttf', buffer: png },
      { name: 'empty.otf', mimeType: 'font/otf', buffer: Buffer.alloc(0) },
      { name: 'huge.woff', mimeType: 'font/woff', buffer: Buffer.alloc(20 * 1024 * 1024 + 1) },
      { name: 'notes.woff2', mimeType: 'font/woff2', buffer: Buffer.from('<script>alert(1)</script> just text') },
    ]);
  const refused = fontPopover(page).getByRole('region', { name: '5 fonts were not added' });
  await expect(refused.getByRole('listitem')).toHaveText([
    /^cut\.woff2This font could not be loaded/,
    /^picture\.ttfThis file is not a TTF, OTF, WOFF or WOFF2 font/,
    /^empty\.otfThis file is not a TTF/,
    /^huge\.woffThis file is larger than 20 MB/,
    /^notes\.woff2This file is not a TTF/,
  ]);
  expect(await (await editorStore(page)).evaluate((store) => store.getState().project.assets)).toEqual([]);
  await expect(undo(page)).toHaveAccessibleName('Undo Add layer');
  await fontPopover(page).getByRole('button', { name: 'Dismiss the list of fonts not added' }).click();
  await expect(refused).toBeHidden();
});

test('gives the focus to the font popover when the list of refused fonts is dismissed, and picks no font with the same key', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await fontTrigger(page).click();
  await fontPopover(page).getByTestId('import-font').setInputFiles({ name: 'bad.woff2', mimeType: 'font/woff2', buffer: Buffer.from('no font') });
  const before = (await firstText(page)).fontId;
  await fontPopover(page).getByRole('button', { name: 'Dismiss the list of fonts not added' }).focus();
  await holdKey(page, 'Enter');
  await page.keyboard.press('Enter');
  await expect(fontPopover(page)).toBeFocused();
  expect(await fontPopover(page).evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid');
  expect((await firstText(page)).fontId).toBe(before);
});

test('draws a text whose font is missing in the default font and names the font in the warnings', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await (await editorStore(page)).evaluate((store) => {
    store.dispatch({ type: 'addAsset', asset: { sha256: 'a'.repeat(64), ext: 'ttf', kind: 'font', name: 'Brand Display.ttf' } });
  });
  await patchTexts(page, { fontId: `user-${'a'.repeat(64)}` });
  await expect(section(page).getByText('Brand Display is not available, so the default font is used.')).toBeVisible();
  await expect(fontTrigger(page)).toHaveAccessibleName('Font: Brand Display');
  await page.getByRole('button', { name: '1 warning' }).click();
  await expect(page.getByText('Text: Brand Display is not available, so the default font is used.')).toBeVisible();
});

test('says a font is missing in plain words, never by its id, when the project has no name for it', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await patchTexts(page, { fontId: `user-${'b'.repeat(64)}` });
  await expect(section(page).getByText('The font of this text is not available, so the default font is used.')).toBeVisible();
  await expect(fontTrigger(page)).toHaveAccessibleName('Font: Missing font');
  await expect(page.getByRole('complementary', { name: 'Inspector' }).getByRole('button', { name: /^Font: / })).toHaveAccessibleName('Font: Missing font');
  await page.getByRole('button', { name: '1 warning' }).click();
  await expect(page.getByText('Text: The font of this text is not available, so the default font is used.')).toBeVisible();
  expect(await page.locator('body').innerText()).not.toContain('user-');
});

test('names an imported font without a stored name in plain words, never by any part of its hash', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  const sha256 = 'c0ffee12'.repeat(8);
  await (await editorStore(page)).evaluate((store, hash) => {
    store.dispatch({ type: 'addAsset', asset: { sha256: hash, ext: 'ttf', kind: 'font' } });
  }, sha256);
  await patchTexts(page, { fontId: `user-${sha256}` });
  await expect(section(page).getByText('Imported font is not available, so the default font is used.')).toBeVisible();
  await expect(fontTrigger(page)).toHaveAccessibleName('Font: Imported font');
  await expect(page.getByRole('complementary', { name: 'Inspector' }).getByRole('button', { name: /^Font: / })).toHaveAccessibleName('Font: Imported font');
  await fontTrigger(page).click();
  await expect(fontPopover(page).getByRole('group', { name: 'Your fonts' }).getByRole('option')).toHaveText(['Imported font']);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '1 warning' }).click();
  await expect(page.getByText('Text: Imported font is not available, so the default font is used.')).toBeVisible();
  const readable = await page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll('[aria-label],[title]')].map((node) => `${node.getAttribute('aria-label') ?? ''} ${node.getAttribute('title') ?? ''}`)].join(' '));
  expect(readable).not.toContain(sha256.slice(0, 8));
});

test('keeps the words around an imported font name in order, whatever characters the name holds', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await (await editorStore(page)).evaluate((store) => {
    store.dispatch({ type: 'addAsset', asset: { sha256: 'd'.repeat(64), ext: 'ttf', kind: 'font', name: 'Hand\u202Egnp.ttf' } });
  });
  await patchTexts(page, { fontId: `user-${'d'.repeat(64)}` });
  const alert = section(page).getByText(/is not available/);
  await expect(alert).toHaveText('Handgnp is not available, so the default font is used. Pick another font or import the file again.');
  await expect(alert.locator('bdi')).toHaveText('Handgnp');
  await expect(fontTrigger(page).locator('[dir="auto"]')).toHaveText('Handgnp');
  await fontTrigger(page).click();
  await expect(fontPopover(page).getByRole('group', { name: 'Your fonts' }).getByRole('option').locator('[dir="auto"]')).toHaveText('Handgnp');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '1 warning' }).click();
  const item = page.getByRole('listitem').filter({ hasText: 'is not available' });
  await expect(item).toHaveText('Text: Handgnp is not available, so the default font is used.');
  await expect(item.locator('bdi')).toHaveText('Handgnp');
});

test('wraps a long unbroken font name inside the alert and the warnings item, so the whole sentence stays readable', async () => {
  launched = await launch();
  const { app, page } = launched;
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setContentSize(1100, 700);
  });
  await addText(page);
  await (await editorStore(page)).evaluate((store) => {
    store.dispatch({ type: 'addAsset', asset: { sha256: 'e'.repeat(64), ext: 'ttf', kind: 'font', name: `${'W'.repeat(196)}.ttf` } });
  });
  await patchTexts(page, { fontId: `user-${'e'.repeat(64)}` });
  const fits = (node: Element, { words, outer }: { words: string; outer: string }) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let rect: DOMRect | null = null;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const at = (text.textContent ?? '').indexOf(words);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + words.length);
      rect = range.getBoundingClientRect();
    }
    const box = (node.closest(outer) ?? node).getBoundingClientRect();
    return { overflow: node.scrollWidth - node.clientWidth, inside: rect !== null && rect.left >= box.left - 1 && rect.right <= box.right + 1 };
  };
  const picture = async (name: string) => {
    await mkdir(shots, { recursive: true });
    for (const theme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await settle(page);
      await page.screenshot({ path: join(shots, `long-font-name-${name}-${theme}.png`) });
    }
  };
  const alert = section(page).locator('.text-alert p').filter({ hasText: 'is not available' });
  expect(await alert.evaluate(fits, { words: 'Pick another font or import the file again.', outer: '.text-alert' })).toEqual({ overflow: 0, inside: true });
  await picture('alert');
  await page.getByRole('button', { name: '1 warning' }).click();
  const item = page.getByRole('listitem').filter({ hasText: 'is not available' });
  expect(await item.evaluate(fits, { words: 'so the default font is used.', outer: 'ul' })).toEqual({ overflow: 0, inside: true });
  await picture('warnings');
});

test('caps the selected-item line, so a very long wording leaves the Wording field near the top of the section', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await setWording(page, 'Long caption '.repeat(77));
  const section_ = await section(page).boundingBox();
  const field = await wording(page).boundingBox();
  if (!section_ || !field) throw new Error('no box');
  expect(field.y - section_.y).toBeLessThan(400);
});

test('marks an overflowing text on its row and beside the editor, and turns auto-fit on with one action', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await patchTexts(page, { autoFit: false });
  await setWording(page, 'A headline far too long for its box, running on and on across many lines until it spills out');
  await expect(row(page, 'A headline far too long')).toHaveAccessibleName(/does not fit its box/);
  const alert = section(page).getByText('This text does not fit its box');
  await expect(alert).toBeVisible();
  await section(page).getByRole('button', { name: 'Turn on auto-fit' }).click();
  expect((await firstText(page)).autoFit).toBe(true);
  await expect(alert).toBeHidden();
  await expect(undo(page)).toHaveAccessibleName('Undo Auto-fit');
});

test('says when locked texts are skipped, and keeps focus in the section when the font list closes because its text was locked', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await setWording(page, 'Open');
  await section(page).getByRole('button', { name: 'Add text' }).click();
  await setWording(page, 'Shut');
  await row(page, 'Shut').click();
  await row(page, 'Shut').getByRole('button', { name: /^Lock/ }).click();
  await row(page, 'Open').click({ modifiers: ['Shift'] });
  await expect(section(page).getByText('1 locked text keeps its wording and type.')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Inspector' }).getByText('1 locked layer keeps its look and place.')).toBeVisible();
  await section(page).getByRole('button', { name: 'Uppercase' }).click();
  expect((await texts(page)).map((layer) => layer.uppercase ?? false)).toEqual([true, false]);
  await row(page, 'Open').click();
  await fontTrigger(page).click();
  await expect(fontPopover(page)).toBeVisible();
  // The search field has focus, which keeps the lock key for typing; an undo or another window could lock the text instead.
  await (await editorStore(page)).evaluate((store) => {
    store.dispatch({ type: 'setLayerProps', layerIds: store.getState().selection, patch: { locked: true } });
  });
  await expect(fontPopover(page)).toBeHidden();
  const focused = await page.evaluate(() => document.activeElement?.id ?? document.activeElement?.tagName);
  expect(focused).toBe('panel-text');
});

for (const theme of ['dark', 'light'] as const) {
  test(`keeps the labels and icons of the section's buttons at 4.5:1 and pressed and mixed borders at 3:1 in ${theme}`, async () => {
    launched = await launch();
    const { page } = launched;
    await page.emulateMedia({ colorScheme: theme });
    await addText(page);
    await section(page).getByRole('button', { name: 'Uppercase' }).click();
    await section(page).getByRole('button', { name: 'Shadow', exact: true }).click();
    await settle(page);
    // The colour transitions of the controls end within this.
    await page.waitForTimeout(350);
    const measure = () => section(page).evaluate((panel) => {
      const rgb = (colour: string): number[] => (colour.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const luminance = ([r = 0, g = 0, b = 0]: number[]): number => {
        const channel = (value: number): number => {
          const c = value / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      };
      const contrast = (a: string, b: string): number => {
        const [high = 0, low = 0] = [luminance(rgb(a)), luminance(rgb(b))].sort((x, y) => y - x);
        return Math.round(((high + 0.05) / (low + 0.05)) * 100) / 100;
      };
      const backOf = (node: Element | null): string => {
        let back = node;
        while (back && getComputedStyle(back).backgroundColor === 'rgba(0, 0, 0, 0)') back = back.parentElement;
        return getComputedStyle(back ?? document.body).backgroundColor;
      };
      return [...panel.querySelectorAll('.text-toggle, .text-aligns button, .text-mark')].map((node) => {
        const style = getComputedStyle(node);
        const state = { true: ' (pressed)', mixed: ' (mixed)' }[node.getAttribute('aria-pressed') ?? ''];
        return {
          name: `${node.getAttribute('aria-label') ?? node.textContent}${state ?? ''}`,
          text: contrast(style.color, backOf(node)),
          border: state === undefined ? null : contrast(style.borderTopColor, backOf(node.parentElement)),
        };
      });
    });
    const check = (ratios: Awaited<ReturnType<typeof measure>>) => {
      console.log(`${theme}: ${JSON.stringify(ratios)}`);
      for (const entry of ratios) {
        expect(entry.text, entry.name).toBeGreaterThanOrEqual(4.5);
        if (entry.border !== null) expect(entry.border, entry.name).toBeGreaterThanOrEqual(3);
      }
    };
    const ratios = await measure();
    expect(ratios.filter((entry) => entry.name.endsWith('(pressed)'))).toHaveLength(4);
    check(ratios);
    await section(page).getByRole('button', { name: 'Add text' }).click();
    await row(page, 'Say what').first().click();
    await row(page, 'Say what').last().click({ modifiers: ['Shift'] });
    await page.waitForTimeout(350);
    const mixed = await measure();
    expect(mixed.filter((entry) => entry.name.endsWith('(mixed)')).length).toBeGreaterThan(0);
    check(mixed);
  });
}


/** Gives the first slide `count` texts whose missing font has a long name, so each draws one long warning. */
const longWarnings = async (page: Page, count: number, repeats = 6) => {
  await addText(page);
  await (await editorStore(page)).evaluate((store, { total, name }) => {
    store.dispatch({ type: 'addAsset', asset: { sha256: 'f'.repeat(64), ext: 'ttf', kind: 'font', name } });
    const [first] = store.getState().project.slides[0]?.layers ?? [];
    if (first?.type !== 'text') return;
    for (let index = 1; index < total; index += 1) store.dispatch({ type: 'addLayer', layer: { ...first, y: first.y + index * 40 } });
    const ids = (store.getState().project.slides[0]?.layers ?? []).map((layer) => layer.id);
    store.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { type: 'text', fontId: `user-${'f'.repeat(64)}` } });
  }, { total: count, name: `${'Brand Display Condensed '.repeat(repeats)}.ttf` });
};

/** Where the open warnings list lies against the canvas, the chip and every bar drawn over the canvas. */
const warningsPlace = (page: Page) =>
  page.locator('.warnings-list').evaluate((list) => {
    const box = list.getBoundingClientRect();
    const canvas = list.closest('.canvas')?.getBoundingClientRect();
    const chip = list.parentElement?.querySelector('.warnings-button')?.getBoundingClientRect();
    const bars = [...document.querySelectorAll('.canvas .ruler, .align-toolbar, .canvas-controls')].map((bar) => bar.getBoundingClientRect());
    const overlaps = bars.filter((bar) => box.left < bar.right && box.right > bar.left && box.top < bar.bottom && box.bottom > bar.top).length;
    const inside = canvas !== undefined && box.left >= canvas.left - 1 && box.right <= canvas.right + 1 && box.top >= canvas.top - 1 && box.bottom <= canvas.bottom + 1;
    return { inside, overlaps, below: chip !== undefined && box.top >= chip.bottom, chipTop: chip ? chip.top - (canvas?.top ?? 0) : 0 };
  });

/** The canvas view: the strip's offset and zoom. */
const canvasView = async (page: Page) => {
  const strip = page.getByTestId('strip');
  return { transform: await strip.evaluate((node) => (node as HTMLElement).style.transform), zoom: await strip.getAttribute('data-zoom') };
};

const selectedPlace = async (page: Page) =>
  (await editorStore(page)).evaluate((store) => {
    const layer = store.getState().project.slides[0]?.layers.find((candidate) => candidate.id === store.getState().selection[0]);
    return layer ? { x: layer.x, y: layer.y } : null;
  });

test('scrolls the open warnings list under the wheel and leaves the canvas view alone, even at the end of the list', async () => {
  launched = await launch();
  const { page } = launched;
  await longWarnings(page, 30);
  await page.getByRole('button', { name: '30 warnings' }).click();
  const list = page.getByRole('list', { name: 'Warnings on this slide' });
  await expect(list).toBeVisible();
  const box = await list.boundingBox();
  if (!box) throw new Error('no list');
  const view = await canvasView(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  expect(await canvasView(page)).toEqual(view);
  await list.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await page.mouse.wheel(0, 400);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await settle(page);
  expect(await canvasView(page)).toEqual(view);
  const canvas = await page.locator('.canvas').boundingBox();
  if (!canvas) throw new Error('no canvas');
  await page.mouse.move(canvas.x + 40, canvas.y + canvas.height / 2);
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await canvasView(page)).transform).not.toBe(view.transform);
});

test('scrolls the focused warnings list with the arrow keys without nudging the selected layer, and nudges again after Escape', async () => {
  launched = await launch();
  const { page } = launched;
  await longWarnings(page, 30);
  const place = await selectedPlace(page);
  expect(place).not.toBeNull();
  const undoName = await undo(page).evaluate((node) => `${node.getAttribute('aria-label') ?? ''}|${node.getAttribute('title') ?? ''}|${node.textContent}`);
  const chip = page.getByRole('button', { name: '30 warnings' });
  await chip.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  const list = page.getByRole('list', { name: 'Warnings on this slide' });
  await expect(list).toBeFocused();
  await settle(page);
  // Chromium can drop a key's scroll, on any page, when no frame comes while it runs; the next press then scrolls.
  await expect.poll(async () => {
    await page.keyboard.press('ArrowDown');
    return list.evaluate((node) => node.scrollTop);
  }).toBeGreaterThan(0);
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('ArrowRight');
  await settle(page);
  expect(await selectedPlace(page)).toEqual(place);
  expect(await undo(page).evaluate((node) => `${node.getAttribute('aria-label') ?? ''}|${node.getAttribute('title') ?? ''}|${node.textContent}`)).toBe(undoName);
  await page.keyboard.press('Escape');
  await expect(chip).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => selectedPlace(page)).not.toEqual(place);
});

// Scrollbars that take width, as on Windows and Linux; macOS shows them so only with a mouse, or when told to for this one launch.
const wideScrollbars = process.platform === 'darwin' ? ['-AppleShowScrollBars', 'Always'] : [];

test('keeps the place in the scrolled warnings list when the slide is drawn again and when the window shrinks and grows back', async () => {
  launched = await launch(wideScrollbars);
  const { app, page } = launched;
  await longWarnings(page, 30);
  await page.getByRole('button', { name: '30 warnings' }).click();
  const list = page.getByRole('list', { name: 'Warnings on this slide' });
  const state = () => list.evaluate((node) => ({ height: node.clientHeight, scrollTop: node.scrollTop }));
  await list.evaluate((node) => {
    node.scrollTop = 300;
  });
  const { height } = await state();
  const redraw = async (opacity: number) => {
    const drawn = Number(await renders(page));
    await patchTexts(page, { opacity });
    await expect.poll(async () => Number(await renders(page))).toBeGreaterThan(drawn);
    await settle(page);
  };
  await redraw(0.5);
  expect(await state()).toEqual({ height, scrollTop: 300 });
  const size = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
  for (const [width, tall] of [[1100, 700], [size.width, size.height]] as const) {
    await app.evaluate(({ BrowserWindow }, bounds) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(bounds.width, bounds.tall);
    }, { width, tall });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
  }
  await expect.poll(state).toEqual({ height, scrollTop: 300 });
  const left = () => list.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop);
  await list.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await redraw(0.8);
  expect(await left(), 'from the end of the list').toBeLessThan(1);
});

test('opens the warnings list at its top, also after a slide change, on the first opening on another slide and when opened again', async () => {
  launched = await launch();
  const { page } = launched;
  await longWarnings(page, 30);
  const store = await editorStore(page);
  const chip = page.getByRole('button', { name: '30 warnings' });
  const list = page.getByRole('list', { name: 'Warnings on this slide' });
  const slides = await store.evaluate((editor) => {
    const [first] = editor.getState().project.slides;
    if (first) editor.dispatch({ type: 'duplicateSlide', slideId: first.id, name: 'Slide 2' });
    return editor.getState().project.slides.map((slide) => slide.id);
  });
  const show = async (index: number) => {
    await store.evaluate((editor, id) => {
      if (id !== undefined) editor.dispatch({ type: 'setCurrentSlide', slideId: id });
    }, slides[index]);
    await expect(chip).toBeVisible();
    await settle(page);
  };
  const top = () => list.evaluate((node) => node.scrollTop);
  const scroll = async () => {
    await list.evaluate((node) => {
      node.scrollTop = 300;
    });
    expect(await top()).toBe(300);
  };
  // Both slides are drawn once, so each has its warnings when it is shown again.
  await show(1);
  await show(0);
  await chip.click();
  await scroll();
  await show(1);
  expect(await top(), 'the slide changed under the open list').toBe(0);
  await scroll();
  await chip.click();
  await expect(list).toBeHidden();
  await chip.click();
  expect(await top(), 'opened again').toBe(0);
  await scroll();
  await chip.click();
  await show(0);
  await chip.click();
  expect(await top(), 'opened on another slide').toBe(0);
});

test('shows the whole warnings list without a scrollbar once there is room for it again, with scrollbars that take width', async () => {
  launched = await launch(wideScrollbars);
  const { app, page } = launched;
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setContentSize(1100, 700);
  });
  await longWarnings(page, 3, 1);
  const chip = page.getByRole('button', { name: '3 warnings' });
  await chip.click();
  const list = page.getByRole('list', { name: 'Warnings on this slide' });
  // The interface font differs between systems, so the layer names grow until the list is too tall for the least room on the way
  // (about 180 px) and is taller when a scrollbar narrows it. That it fits at the end is checked there.
  const name = await list.evaluate((node) => {
    const copy = node.cloneNode(true) as HTMLElement;
    copy.style.maxHeight = 'none';
    node.after(copy);
    const height = (overflow: string) => {
      copy.style.overflowY = overflow;
      return copy.getBoundingClientRect().height;
    };
    let grown = 'Text';
    while (height('hidden') < 200 || height('scroll') === height('hidden')) {
      // One letter at a time: whole words can wrap the same way at both widths for ever.
      for (const item of copy.children) item.prepend('n');
      grown = `n${grown}`;
      if (grown.length > 200) throw new Error('no layer name gives such a list');
    }
    copy.remove();
    return grown;
  });
  await patchTexts(page, { name });
  await expect(list.getByRole('listitem').last()).toContainText(`${name}: `);
  await settle(page);
  const bar = () => list.evaluate((node) => (node as HTMLElement).offsetWidth - node.clientWidth - 2);
  /** The list's height without a cap, and the larger of the rooms above and below the chip, 6 px clear at both ends. In whole
   * device px, as Chromium rounds the content and the inside of a box before it compares them for a scrollbar. */
  const fit = () => list.evaluate((node) => {
    const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect() ?? new DOMRect();
    const copy = node.cloneNode(true) as HTMLElement;
    copy.style.maxHeight = 'none';
    node.after(copy);
    const { height } = copy.getBoundingClientRect();
    copy.remove();
    const button = rect('.warnings-button');
    const room = Math.max(button.top - rect('.ruler-x').bottom, rect('.canvas-controls').top - button.bottom) - 12;
    return { height: Math.round(height * devicePixelRatio), room: Math.round(room * devicePixelRatio) };
  });
  const canvas = await page.locator('.canvas').boundingBox();
  if (!canvas) throw new Error('no canvas');
  await page.mouse.move(canvas.x + 60, canvas.y + canvas.height / 2);
  const bars: number[] = [];
  for (let step = 0; step < 60; step += 1) {
    const place = (await chip.boundingBox())?.y ?? 0;
    if (place - canvas.y < 70) break;
    // Steps lower than a line, so one of them has room for the list only without a scrollbar.
    await page.mouse.wheel(0, 10);
    await expect.poll(async () => (await chip.boundingBox())?.y ?? 0).toBeLessThan(place);
    const { height, room } = await fit();
    bars.push(await bar());
    expect((bars.at(-1) ?? 0) > 0, `a scrollbar on a list of ${String(height)} device px in a room of ${String(room)}`).toBe(height > room);
  }
  expect(Math.max(...bars), 'the list was capped on the way').toBeGreaterThan(0);
  const { height, room } = await fit();
  expect(height, 'the list fits the room at the end').toBeLessThanOrEqual(room);
  expect(await bar()).toBe(0);
  expect(await list.evaluate((node) => node.scrollHeight - node.clientHeight)).toBe(0);
});

test('scrolls the focused warnings list on the first press of a key', async () => {
  // A scroll without animation, which no late frame can drop.
  launched = await launch(['--disable-smooth-scrolling']);
  const { page } = launched;
  await longWarnings(page, 30);
  const chip = page.getByRole('button', { name: '30 warnings' });
  const list = page.getByRole('list', { name: 'Warnings on this slide' });
  const press = async (key: string) => {
    await chip.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(list).toBeFocused();
    await page.keyboard.press(key);
  };
  await press('ArrowDown');
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await press('End');
  await expect.poll(() => list.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThan(1);
  await page.keyboard.press('Home');
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBe(0);
});

const warningShots = join(root, 'test-results/warnings-shots');

for (const count of [1, 3, 10]) {
  for (const [size, window] of [['default', null], ['small', { width: 1100, height: 700 }]] as const) {
    test(`keeps ${String(count)} long warnings inside the canvas and clear of its bars at the ${size} window, near the chip's natural place and the top edge`, async () => {
      launched = await launch();
      const { app, page } = launched;
      if (window) {
        await app.evaluate(({ BrowserWindow }, bounds) => {
          BrowserWindow.getAllWindows()[0]?.setContentSize(bounds.width, bounds.height);
        }, window);
      }
      await longWarnings(page, count);
      const chip = page.getByRole('button', { name: count === 1 ? '1 warning' : `${String(count)} warnings` });
      const list = page.getByRole('list', { name: 'Warnings on this slide' });
      const picture = async (place: string) => {
        await mkdir(warningShots, { recursive: true });
        for (const theme of ['dark', 'light'] as const) {
          await page.emulateMedia({ colorScheme: theme });
          await settle(page);
          await page.screenshot({ path: join(warningShots, `warnings-${String(count)}-${size}-${place}-${theme}.png`) });
        }
      };
      await chip.focus();
      await page.keyboard.press('Enter');
      await expect(list).toBeVisible();
      expect(await warningsPlace(page)).toMatchObject({ inside: true, overlaps: 0 });
      await picture('natural');
      await page.keyboard.press('Tab');
      await expect(list).toBeFocused();
      const items = list.getByRole('listitem');
      // Chromium drops a scroll key that comes after the last frame of a key's scroll and before its scrollend, on any page.
      const scroll = await list.evaluateHandle((node) => {
        const state = { rested: node.scrollHeight <= node.clientHeight };
        // A dropped scroll ends too, short of the end of the list.
        node.addEventListener('scrollend', () => { state.rested ||= node.scrollHeight - node.clientHeight - node.scrollTop < 1; });
        return state;
      });
      // It can also drop a key's scroll when no frame comes while it runs; the next press then scrolls.
      await expect.poll(async () => {
        await page.keyboard.press('End');
        return list.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop);
      }).toBeLessThan(1);
      await expect(items.last()).toBeInViewport({ ratio: 1 });
      await expect.poll(() => scroll.evaluate(({ rested }) => rested), { message: 'the scroll to the end of the list has ended' }).toBe(true);
      await expect.poll(async () => {
        await page.keyboard.press('Home');
        return list.evaluate((node) => node.scrollTop);
      }).toBe(0);
      await expect(items.first()).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Escape');
      await expect(list).toBeHidden();
      await expect(chip).toBeFocused();
      const canvas = await page.locator('.canvas').boundingBox();
      if (!canvas) throw new Error('no canvas');
      await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
      for (let step = 0; step < 40; step += 1) {
        const top = (await chip.boundingBox())?.y ?? 0;
        if (top - canvas.y < 70) break;
        await page.mouse.wheel(0, 40);
        await expect.poll(async () => (await chip.boundingBox())?.y ?? 0).toBeLessThan(top);
      }
      await chip.click();
      await expect(list).toBeVisible();
      expect(await warningsPlace(page)).toMatchObject({ inside: true, overlaps: 0, below: true });
      await picture('top');
      await page.mouse.click(canvas.x + 40, canvas.y + canvas.height / 2);
      await expect(list).toBeHidden();
    });
  }
}

for (const theme of ['dark', 'light'] as const) {
  for (const [size, window] of [['default', null], ['small', { width: 1100, height: 700 }]] as const) {
    test(`draws the section in ${theme} at the ${size} window`, async () => {
      launched = await launch();
      const { app, page } = launched;
      await app.evaluate(({ nativeTheme }, source) => {
        nativeTheme.themeSource = source;
      }, theme);
      await page.emulateMedia({ colorScheme: theme });
      if (window) {
        await app.evaluate(({ BrowserWindow }, bounds) => {
          BrowserWindow.getAllWindows()[0]?.setContentSize(bounds.width, bounds.height);
        }, window);
      }
      await mkdir(shots, { recursive: true });
      const picture = async (name: string) => {
        await settle(page);
        // The colour transitions of a theme switch end within this.
        await page.waitForTimeout(350);
        await page.screenshot({ path: join(shots, `${name}-${theme}-${size}.png`) });
      };
      const overflows = () => section(page).evaluate((node) => node.scrollWidth - node.clientWidth);
      await openText(page);
      await picture('empty');
      await section(page).getByRole('button', { name: 'Add text' }).click();
      await setWording(page, 'Plan your *week* in one glance');
      await section(page).getByRole('button', { name: 'Add text' }).click();
      await setWording(page, 'سجّل ملاحظاتك _بسرعة_');
      await section(page).getByRole('button', { name: 'Add text' }).click();
      await setWording(page, 'A very long caption that keeps going well past the width of the section so the row must cut it');
      await picture('three');
      expect(await overflows()).toBeLessThanOrEqual(0);
      await setWording(page, 'Track *every habit without the clutter');
      await picture('unclosed');
      await patchTexts(page, { autoFit: false, size: 200 });
      await setWording(page, 'A headline far too long for its box, running on and on across many lines until it spills out');
      await expect(section(page).getByText('This text does not fit its box')).toBeVisible();
      await picture('overflow');
      await row(page, 'Plan your week').click({ modifiers: ['Shift'] });
      await picture('several');
      await row(page, 'Plan your week').click();
      await fontTrigger(page).click();
      await fontPopover(page).getByTestId('import-font').setInputFiles({ name: 'Hand Note Display Regular With A Long Family Name.woff2', mimeType: 'font/woff2', buffer: await readFile(caveat) });
      await expect(fontPopover(page).getByRole('group', { name: 'Your fonts' }).getByRole('option')).toHaveCount(1);
      await picture('font-picker');
      expect(await overflows()).toBeLessThanOrEqual(0);
    });
  }
}
