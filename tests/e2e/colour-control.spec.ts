import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { pauseClock } from './clock';
import { canvasCorner, strayMove } from './pointer';
import { type Bridge, close, editorStore, launch, type Launched } from './launch';
import { fieldParts } from './settle';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });
const trigger = (page: Page, name: string) => inspector(page).getByRole('button', { name: new RegExp(`^${name}: `) });
const popover = (page: Page, name: string) => page.getByRole('dialog', { name });
const layers = async (page: Page) => (await editorStore(page)).evaluate((store) => store.getState().project.slides[0]?.layers ?? []);
const fills = async (page: Page) => (await layers(page)).map((layer) => (layer.type === 'shape' ? layer.fill : undefined));
const undo = (page: Page) => page.getByRole('button', { name: /^Undo/ });
const addText = async (page: Page) => {
  await page.getByRole('tab', { name: 'Text' }).click();
  await page.getByRole('button', { name: 'Add text' }).click();
};

const addShapes = async (page: Page, ...names: ('Rectangle' | 'Ellipse')[]) => {
  await page.getByRole('tab', { name: 'Elements' }).click();
  for (const name of names) await page.getByRole('button', { name }).click();
};

// Opens the popover from the keyboard: focus moves into the swatch grid.
const openByKeyboard = async (page: Page, name: string) => {
  await trigger(page, name).focus();
  await page.keyboard.press('Enter');
  await expect(popover(page, name)).toBeVisible();
};

const setEyeDropper = (page: Page, result: 'pick' | 'cancel' | 'fail' | 'none') =>
  page.evaluate((mode) => {
    const picker =
      mode === 'none'
        ? undefined
        : class {
            open(): Promise<{ sRGBHex: string }> {
              if (mode === 'pick') return Promise.resolve({ sRGBHex: '#123456' });
              return Promise.reject(mode === 'fail' ? new Error('No pixels') : new DOMException('Cancelled', 'AbortError'));
            }
          };
    Object.assign(globalThis, { EyeDropper: picker });
  }, result);

test('sets a fill by typed hex as one undo step and returns focus to the button on Escape', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await openByKeyboard(page, 'Fill');
  await page.keyboard.press('Tab');
  const hex = popover(page, 'Fill').getByRole('textbox', { name: 'Hex' });
  await expect(hex).toBeFocused();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type('da732f');
  await page.keyboard.press('Enter');
  expect(await fills(page)).toEqual(['#DA732F']);
  await page.keyboard.press('Escape');
  await expect(popover(page, 'Fill')).toBeHidden();
  await expect(trigger(page, 'Fill')).toBeFocused();
  await expect(trigger(page, 'Fill')).toHaveAccessibleName('Fill: #DA732F');
  await expect(undo(page)).toHaveAccessibleName('Undo Fill colour');
  await undo(page).click();
  expect(await fills(page)).toEqual(['#3D5AFE']);
});

test('keeps the colour and says why beside the field when the typed hex is not valid', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await openByKeyboard(page, 'Fill');
  const hex = popover(page, 'Fill').getByRole('textbox', { name: 'Hex' });
  await hex.focus();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type('#3D5AF');
  await page.keyboard.press('Enter');
  await expect(hex).toHaveAttribute('aria-invalid', 'true');
  await expect(hex).toHaveAccessibleDescription('Use 3, 6 or 8 hex digits.');
  expect(await fills(page)).toEqual(['#3D5AFE']);
  await expect(undo(page)).toHaveAccessibleName('Undo Add layer');
});

test('sets a text colour by typed hex and keeps the other text colours', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Text' }).click();
  await page.getByRole('button', { name: 'Add text' }).click();
  await openByKeyboard(page, 'Text colour');
  await popover(page, 'Text colour').getByRole('textbox', { name: 'Hex' }).focus();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type('#2F6EDA80');
  await page.keyboard.press('Enter');
  const [text] = await layers(page);
  expect(text?.type === 'text' && text.colours).toEqual({ base: '#2F6EDA80', highlight: '#3D5AFE', accent: '#E8590C' });
  await expect(undo(page)).toHaveAccessibleName('Undo Text colour');
});

test('changes a channel with a slider key run as one undo step, with the track and value for each channel', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await openByKeyboard(page, 'Fill');
  const red = popover(page, 'Fill').getByRole('slider', { name: 'Red slider' });
  await red.focus();
  await pauseClock(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  expect(await fills(page)).toEqual(['#495AFE']);
  await expect(red).toHaveAttribute('aria-valuetext', '73');
  expect(await red.evaluate((node) => getComputedStyle(node).backgroundImage)).toContain('linear-gradient');
  await page.keyboard.press('Escape');
  await undo(page).click();
  expect(await fills(page)).toEqual(['#3D5AFE']);
  await openByKeyboard(page, 'Fill');
  await popover(page, 'Fill').getByRole('radio', { name: 'HSL' }).check();
  const lightness = popover(page, 'Fill').getByRole('slider', { name: 'Lightness slider' });
  await lightness.focus();
  await page.keyboard.press('End');
  expect(await fills(page)).toEqual(['#FFFFFF']);
  await expect(lightness).toHaveAttribute('aria-valuetext', '100 %');
});

// Near the end of the track, where the width of the thumb counts most.
test('drags a channel slider to the same value when a move without a pressed button follows the press', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await openByKeyboard(page, 'Fill');
  const red = popover(page, 'Fill').getByRole('slider', { name: 'Red slider' });
  const box = await red.boundingBox();
  if (!box) throw new Error('no slider');
  const y = box.y + box.height / 2;
  const drag = async (stray: boolean): Promise<string> => {
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    if (stray) await strayMove(page, { x: box.x + box.width / 2, y });
    await page.mouse.move(box.x + 14, y, { steps: 3 });
    await page.mouse.up();
    return red.inputValue();
  };
  const native = await drag(false);
  await red.press('End');
  await expect(red).toHaveValue('255');
  expect(await drag(true)).toBe(native);
});

test('picks a swatch with the arrow keys and Enter as one undo step and marks it chosen', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await openByKeyboard(page, 'Fill');
  const grid = popover(page, 'Fill').getByRole('group', { name: 'Swatches' });
  await expect(grid.getByRole('button', { name: 'Colour #FFFFFF' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(grid.getByRole('button', { name: 'Colour #DA732F' })).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await fills(page)).toEqual(['#DA732F']);
  await expect(grid.getByRole('button', { name: 'Colour #DA732F' })).toHaveAttribute('aria-pressed', 'true');
  await expect(grid.getByRole('button', { name: 'Colour #DA732F' }).locator('svg')).toBeVisible();
  await page.keyboard.press('Escape');
  await undo(page).click();
  expect(await fills(page)).toEqual(['#3D5AFE']);
});

test('takes a colour from the eyedropper as one undo step, changes nothing when the pick is cancelled, and hides the button without one', async () => {
  launched = await launch();
  const { page } = launched;
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await addShapes(page, 'Rectangle');
  await setEyeDropper(page, 'cancel');
  await openByKeyboard(page, 'Fill');
  const dropper = popover(page, 'Fill').getByRole('button', { name: 'Pick a colour from this window' });
  await dropper.focus();
  await page.keyboard.press('Enter');
  await expect(popover(page, 'Fill')).toBeVisible();
  expect(await fills(page)).toEqual(['#3D5AFE']);
  await setEyeDropper(page, 'pick');
  await page.keyboard.press('Enter');
  await expect.poll(() => fills(page)).toEqual(['#123456']);
  await page.keyboard.press('Escape');
  await expect(undo(page)).toHaveAccessibleName('Undo Fill colour');
  await undo(page).click();
  expect(await fills(page)).toEqual(['#3D5AFE']);
  expect(errors).toEqual([]);
  await setEyeDropper(page, 'none');
  await openByKeyboard(page, 'Fill');
  await expect(popover(page, 'Fill').getByRole('textbox', { name: 'Hex' })).toBeVisible();
  await expect(popover(page, 'Fill').getByRole('button', { name: 'Pick a colour from this window' })).toHaveCount(0);
});

const pickAndClose = async (page: Page, group: string, name: string) => {
  await openByKeyboard(page, 'Fill');
  await popover(page, 'Fill').getByRole('group', { name: group }).getByRole('button', { name }).click();
  await page.keyboard.press('Escape');
};
const recent = async (page: Page) => {
  await openByKeyboard(page, 'Fill');
  const names = await popover(page, 'Fill').getByRole('group', { name: 'Recent colours' }).getByRole('button').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
  await page.keyboard.press('Escape');
  return names;
};

// What main holds, which is what the settings file holds.
const saved = (page: Page) =>
  page.evaluate(async () => {
    const result = await (window as unknown as Bridge).framequilt.getSettings();
    return result.ok ? result.value.recentColours : result.error.code;
  });

test('lists recent colours newest first without repeats once each popover closes', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await openByKeyboard(page, 'Fill');
  await expect(popover(page, 'Fill').getByRole('group', { name: 'Recent colours' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await pickAndClose(page, 'Swatches', 'Colour #DA2F3A');
  await pickAndClose(page, 'Swatches', 'Colour #2FDA6E');
  expect(await recent(page)).toEqual(['Colour #2FDA6E', 'Colour #DA2F3A']);
  await pickAndClose(page, 'Recent colours', 'Colour #DA2F3A');
  expect(await recent(page)).toEqual(['Colour #DA2F3A', 'Colour #2FDA6E']);
});

test('keeps the colours picked since when the answer to an earlier save arrives late', async () => {
  launched = await launch([], undefined, { preload: join(import.meta.dirname, 'answer-holder.js') });
  const { app, page } = launched;
  type HolderWindow = { answerHolder: Record<'hold' | 'releaseFirst' | 'release', (channel: string) => void> & { waiting: (channel: string) => number } };
  const holder = (call: 'hold' | 'releaseFirst' | 'release') =>
    app.evaluate((_electron, name) => {
      (globalThis as unknown as HolderWindow).answerHolder[name]('settings:set');
    }, call);
  await addShapes(page, 'Rectangle');
  await holder('hold');
  await pickAndClose(page, 'Swatches', 'Colour #DA2F3A');
  await pickAndClose(page, 'Swatches', 'Colour #2FDA6E');
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as HolderWindow).answerHolder.waiting('settings:set'))).toBe(2);
  await holder('releaseFirst');
  // Main answers in order, so once this answer is here the held one has arrived too.
  expect(await saved(page)).toEqual(['#2FDA6E', '#DA2F3A']);
  expect(await recent(page)).toEqual(['Colour #2FDA6E', 'Colour #DA2F3A']);
  await pickAndClose(page, 'Recent colours', 'Colour #DA2F3A');
  await holder('release');
  await expect.poll(() => saved(page)).toEqual(['#DA2F3A', '#2FDA6E']);
  expect(await recent(page)).toEqual(['Colour #DA2F3A', 'Colour #2FDA6E']);
});

test('takes a colour off the recent list again when it could not be saved', async () => {
  launched = await launch();
  const { app, page } = launched;
  await addShapes(page, 'Rectangle');
  await pickAndClose(page, 'Swatches', 'Colour #DA2F3A');
  await expect.poll(() => saved(page)).toEqual(['#DA2F3A']);
  // From here on the last step of every write fails, as on a full disk.
  await app.evaluate(() => {
    process.getBuiltinModule('node:fs/promises').rename = () => Promise.reject(new Error('no space left'));
    process.getBuiltinModule('node:module').syncBuiltinESMExports();
  });
  await pickAndClose(page, 'Swatches', 'Colour #2FDA6E');
  await expect.poll(() => recent(page)).toEqual(['Colour #DA2F3A']);
  expect(await saved(page)).toEqual(['#DA2F3A']);
});

test('shows Mixed for layers with different fills and gives the first pick to all of them in one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle', 'Ellipse');
  await page.keyboard.press(`${mod}+a`);
  await expect(trigger(page, 'Fill')).toHaveAccessibleName('Fill: Mixed');
  await openByKeyboard(page, 'Fill');
  await expect(popover(page, 'Fill').getByRole('textbox', { name: 'Hex' })).toHaveAttribute('placeholder', 'Mixed');
  await page.keyboard.press('Enter');
  expect(await fills(page)).toEqual(['#FFFFFF', '#FFFFFF']);
  await page.keyboard.press('Escape');
  await expect(trigger(page, 'Fill')).toHaveAccessibleName('Fill: #FFFFFF');
  await undo(page).click();
  expect(await fills(page)).toEqual(['#3D5AFE', '#E8590C']);
});

test('closes on a press outside the popover', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await openByKeyboard(page, 'Fill');
  const corner = await canvasCorner(page);
  await page.mouse.click(corner.x, corner.y);
  await expect(popover(page, 'Fill')).toBeHidden();
});

test('tells the user in the popover when the eyedropper fails, and changes nothing', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await setEyeDropper(page, 'fail');
  await openByKeyboard(page, 'Fill');
  await popover(page, 'Fill').getByRole('button', { name: 'Pick a colour from this window' }).click();
  await expect(popover(page, 'Fill').getByText('No colour was picked.')).toBeVisible();
  expect(await fills(page)).toEqual(['#3D5AFE']);
});

const closeWays = {
  Escape: async (page: Page) => {
    await page.keyboard.press('Escape');
  },
  'a press outside': async (page: Page) => {
    const corner = await canvasCorner(page);
    await page.mouse.click(corner.x, corner.y);
  },
  'Tab out': async (page: Page) => {
    for (let press = 0; press < 30 && (await popover(page, 'Fill').isVisible()); press += 1) await page.keyboard.press('Tab');
  },
} as const;

for (const how of ['Escape', 'a press outside', 'Tab out'] as const) {
  for (const [kind, typed] of [
    ['valid', 'da732f'],
    ['invalid', '#12345'],
  ] as const) {
    // Escape discards what was typed; the other ways apply valid text, as a number field applies its text on blur.
    const applied = kind === 'valid' && how !== 'Escape';
    test(`${applied ? 'applies' : 'drops'} ${kind} typed hex on closing by ${how}, and leaves no error behind`, async () => {
      launched = await launch();
      const { page } = launched;
      await addShapes(page, 'Rectangle');
      await openByKeyboard(page, 'Fill');
      const hex = popover(page, 'Fill').getByRole('textbox', { name: 'Hex' });
      await hex.focus();
      await page.keyboard.press(`${mod}+a`);
      await page.keyboard.type(typed);
      await closeWays[how](page);
      await expect(popover(page, 'Fill')).toBeHidden();
      expect(await fills(page)).toEqual([applied ? '#DA732F' : '#3D5AFE']);
      // A press on the empty canvas also clears the selection, so the shape is selected again before the next open.
      const [shape] = await layers(page);
      await (await editorStore(page)).evaluate((store, id) => {
        store.dispatch({ type: 'select', layerIds: [id] });
      }, shape?.id ?? '');
      await openByKeyboard(page, 'Fill');
      await expect(hex).toHaveValue(applied ? '#DA732F' : '#3D5AFE');
      await expect(hex).not.toHaveAttribute('aria-invalid');
      await expect(popover(page, 'Fill').locator('.hex-error')).toBeEmpty();
      await expect(popover(page, 'Fill').getByRole('group', { name: 'Recent colours' })).toHaveCount(applied ? 1 : 0);
      if (!applied) return;
      const recent = await popover(page, 'Fill').getByRole('group', { name: 'Recent colours' }).getByRole('button').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
      expect(recent).toEqual(['Colour #DA732F']);
      await page.keyboard.press('Escape');
      await expect(undo(page)).toHaveAccessibleName('Undo Fill colour');
      await undo(page).click();
      expect(await fills(page)).toEqual(['#3D5AFE']);
    });
  }
}

test('closes and returns focus to the button when Tab leaves the colour popover, in both directions', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  for (const key of ['Tab', 'Shift+Tab']) {
    await openByKeyboard(page, 'Fill');
    for (let press = 0; press < 30 && (await popover(page, 'Fill').isVisible()); press += 1) await page.keyboard.press(key);
    await expect(popover(page, 'Fill')).toBeHidden();
    await expect(trigger(page, 'Fill')).toBeFocused();
  }
  // Escape now belongs to the app again, which keeps the selection while nothing else is open.
  await expect(trigger(page, 'Fill')).toBeVisible();
});

test('keeps Escape inside the popover after a press on its empty space', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await openByKeyboard(page, 'Fill');
  const box = await popover(page, 'Fill').boundingBox();
  if (!box) throw new Error('no popover');
  await page.mouse.click(box.x + 4, box.y + box.height - 4);
  await page.keyboard.press('Escape');
  await expect(popover(page, 'Fill')).toBeHidden();
  await expect(trigger(page, 'Fill')).toBeFocused();
  expect((await editorStore(page).then((store) => store.evaluate((editor) => editor.getState().selection))).length).toBe(1);
});

test('rounds the announced channel value to what the field shows', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await openByKeyboard(page, 'Fill');
  const hex = popover(page, 'Fill').getByRole('textbox', { name: 'Hex' });
  await hex.focus();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type('#FFFFFE');
  await page.keyboard.press('Enter');
  await popover(page, 'Fill').getByRole('radio', { name: 'HSL' }).check();
  await expect(popover(page, 'Fill').getByRole('spinbutton', { name: 'Lightness' })).toHaveAttribute('aria-valuenow', '100');
  await expect(popover(page, 'Fill').getByRole('slider', { name: 'Lightness slider' })).toHaveAttribute('aria-valuenow', '100');
});

test('keeps the drag labels beside the colour sliders at least 24 px wide', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await openByKeyboard(page, 'Fill');
  const widths = await popover(page, 'Fill').locator('.number-label').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().width));
  expect(widths.length).toBe(4);
  for (const width of widths) expect(width).toBeGreaterThanOrEqual(24);
});

test('keeps the word Mixed and the unit inside each channel field with text tokens at 110 %', async () => {
  launched = await launch();
  const { page } = launched;
  await page.evaluate(() => {
    const root = document.documentElement;
    for (const token of ['--text-xs', '--text-sm']) root.style.setProperty(token, `${String(parseFloat(getComputedStyle(root).getPropertyValue(token)) * 1.1)}px`);
  });
  await addShapes(page, 'Rectangle', 'Ellipse');
  await page.keyboard.press(`${mod}+a`);
  await openByKeyboard(page, 'Fill');
  await expect(popover(page, 'Fill').getByRole('spinbutton', { name: 'Alpha' })).toHaveAttribute('placeholder', 'Mixed');
  const fields = await popover(page, 'Fill').locator('.number-box').evaluateAll((boxes) =>
    boxes.map((box) => {
      const input = box.querySelector('input');
      return { outside: box.scrollWidth - box.clientWidth, cut: input ? input.scrollWidth - input.clientWidth : null };
    }),
  );
  expect(fields).toEqual(Array.from({ length: 4 }, () => ({ outside: 0, cut: 0 })));
  // scrollWidth does not count a placeholder, so the shown text is measured too. Label and text both fit here, so neither may be cut.
  const shown = await fieldParts(popover(page, 'Fill').locator('.number-box'), false);
  expect(shown.filter(({ cut }) => cut.length > 0)).toEqual([]);
  const alpha = popover(page, 'Fill').getByRole('spinbutton', { name: 'Alpha' });
  const unit = () =>
    alpha.evaluate((input) => {
      const box = input.closest('.number-box');
      return { outside: box && box.scrollWidth - box.clientWidth, left: box?.querySelector('.number-unit')?.getBoundingClientRect().left };
    });
  const before = await unit();
  for (const draft of ['99.9999', '99.999999']) {
    await alpha.fill(draft);
    expect.soft(await unit(), `draft ${draft}`).toEqual({ ...before, outside: 0 });
  }
});

test('offers the brand colours once each, by name and keyboard, and a pick is one undo step', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const store = await editorStore(page);
  const brandGroup = () => popover(page, 'Fill').getByRole('group', { name: 'Brand colours' });
  await openByKeyboard(page, 'Fill');
  await expect(brandGroup()).toHaveCount(0);
  await page.keyboard.press('Escape');
  // No command sets a brand yet, so the test reads the project through a wrapper that adds one.
  await store.evaluate((editor) => {
    const read = editor.getState.bind(editor);
    const seen = new WeakMap<object, ReturnType<typeof read>>();
    editor.getState = () => {
      const state = read();
      const branded = seen.get(state) ?? { ...state, project: { ...state.project, brand: { name: 'Brand', palette: ['#112233', '#3d5afe', '#112233', 'not a colour', '#AABBCC80'], fontIds: [] } } };
      seen.set(state, branded);
      return branded;
    };
    // Selecting again makes the inspector read the wrapped state.
    const ids = (editor.getState().project.slides[0]?.layers ?? []).map((layer) => layer.id);
    editor.dispatch({ type: 'clearSelection' });
    editor.dispatch({ type: 'select', layerIds: ids });
  });
  await openByKeyboard(page, 'Fill');
  const names = await brandGroup().getByRole('button').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
  expect(names).toEqual(['Colour #112233', 'Colour #3D5AFE', 'Colour #AABBCC80']);
  await brandGroup().getByRole('button', { name: 'Colour #112233' }).focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  expect(await fills(page)).toEqual(['#AABBCC80']);
  await page.keyboard.press('Escape');
  await expect(undo(page)).toHaveAccessibleName('Undo Fill colour');
  await undo(page).click();
  expect(await fills(page)).toEqual(['#3D5AFE']);
});

for (const control of ['Font', 'Text colour', 'Opacity', 'Fill'] as const) {
  test(`does not let the ${control} control change a locked layer, and marks it disabled`, async () => {
    launched = await launch();
    const { page } = launched;
    if (control === 'Fill') await addShapes(page, 'Rectangle');
    else await addText(page);
    const store = await editorStore(page);
    await store.evaluate((editor) => {
      const ids = (editor.getState().project.slides[0]?.layers ?? []).map((layer) => layer.id);
      editor.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { locked: true } });
    });
    if (control === 'Opacity') {
      await expect(inspector(page).getByRole('slider', { name: 'Opacity slider' })).toBeDisabled();
      await expect(inspector(page).getByRole('spinbutton', { name: 'Opacity', exact: true })).toBeDisabled();
    } else {
      await expect(trigger(page, control)).toBeDisabled();
    }
  });
}

const lockLayers = async (page: Page, which: (index: number) => boolean) => {
  await (await editorStore(page)).evaluate((editor, pattern) => {
    const ids = (editor.getState().project.slides[0]?.layers ?? []).map((layer) => layer.id).filter((_id, index) => pattern[index] === true);
    editor.dispatch({ type: 'setLayerProps', layerIds: ids, patch: { locked: true } });
  }, [0, 1, 2].map(which));
};

for (const control of ['Font', 'Text colour'] as const) {
  test(`closes the ${control} popover and changes nothing when the layer gets locked while it is open`, async () => {
    launched = await launch();
    const { page } = launched;
    await addText(page);
    const before = await layers(page);
    await trigger(page, control).focus();
    await page.keyboard.press('Enter');
    await expect(popover(page, control)).toBeVisible();
    await lockLayers(page, () => true);
    await expect(popover(page, control)).toBeHidden();
    expect(await layers(page)).toEqual(before.map((layer) => ({ ...layer, locked: true })));
  });
}

test('edits only the unlocked layers of a selection that mixes locked and unlocked text, and shows their shared values', async () => {
  launched = await launch();
  const { page } = launched;
  await addText(page);
  await addText(page);
  const store = await editorStore(page);
  // The first layer gets its own colour, then the lock; the selection keeps both.
  await store.evaluate((editor) => {
    const [first, second] = (editor.getState().project.slides[0]?.layers ?? []).map((layer) => layer.id);
    editor.dispatch({ type: 'setLayerProps', layerIds: [first ?? ''], patch: { type: 'text', colours: { base: '#AA0000', highlight: '#3D5AFE', accent: '#E8590C' } } });
    editor.dispatch({ type: 'select', layerIds: [first ?? '', second ?? ''] });
  });
  await lockLayers(page, (index) => index === 0);
  await expect(trigger(page, 'Text colour')).toHaveAccessibleName('Text colour: #16181D');
  await expect(trigger(page, 'Font')).toBeEnabled();
  await openByKeyboard(page, 'Text colour');
  await popover(page, 'Text colour').getByRole('textbox', { name: 'Hex' }).focus();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type('#123456');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await trigger(page, 'Font').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type('bebas');
  await page.keyboard.press('Enter');
  const opacity = inspector(page).getByRole('spinbutton', { name: 'Opacity', exact: true });
  await opacity.fill('50');
  await opacity.press('Enter');
  const [locked, open] = await layers(page);
  expect(locked?.type === 'text' && { fontId: locked.fontId, weight: locked.weight, base: locked.colours.base, opacity: locked.opacity }).toEqual({ fontId: 'inter', weight: 700, base: '#AA0000', opacity: 1 });
  expect(open?.type === 'text' && { fontId: open.fontId, weight: open.weight, base: open.colours.base, opacity: open.opacity }).toEqual({ fontId: 'bebas-neue', weight: 400, base: '#123456', opacity: 0.5 });
});

test('fills only the unlocked shapes of a selection that mixes locked and unlocked shapes', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle', 'Ellipse');
  await page.keyboard.press(`${mod}+a`);
  await lockLayers(page, (index) => index === 0);
  await expect(trigger(page, 'Fill')).toHaveAccessibleName('Fill: #E8590C');
  await openByKeyboard(page, 'Fill');
  await page.keyboard.press('Enter');
  expect(await fills(page)).toEqual(['#3D5AFE', '#FFFFFF']);
});

const typeInvalidHex = async (page: Page) => {
  await popover(page, 'Fill').getByRole('textbox', { name: 'Hex' }).focus();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type('#12345');
};

test('picks a swatch with one click straight after invalid hex text', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await openByKeyboard(page, 'Fill');
  await typeInvalidHex(page);
  await popover(page, 'Fill').getByRole('group', { name: 'Swatches' }).getByRole('button', { name: 'Colour #DA732F' }).click();
  expect(await fills(page)).toEqual(['#DA732F']);
});

test('runs the eyedropper with one click straight after invalid hex text', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await setEyeDropper(page, 'pick');
  await openByKeyboard(page, 'Fill');
  await typeInvalidHex(page);
  await popover(page, 'Fill').getByRole('button', { name: 'Pick a colour from this window' }).click();
  await expect.poll(() => fills(page)).toEqual(['#123456']);
});

test('keeps the popover box the same when a message appears under the hex field', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await setEyeDropper(page, 'fail');
  await openByKeyboard(page, 'Fill');
  const box = () => popover(page, 'Fill').boundingBox();
  // The opening animation moves the box; it is measured at rest.
  await popover(page, 'Fill').evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
  const before = await box();
  await typeInvalidHex(page);
  await page.keyboard.press('Enter');
  await expect(popover(page, 'Fill').getByRole('textbox', { name: 'Hex' })).toHaveAttribute('aria-invalid', 'true');
  expect(await box()).toEqual(before);
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type('#3D5AFE');
  await page.keyboard.press('Enter');
  await popover(page, 'Fill').getByRole('button', { name: 'Pick a colour from this window' }).click();
  await expect(popover(page, 'Fill').locator('.hex-error')).not.toBeEmpty();
  expect(await box()).toEqual(before);
});

test('places the popover against its button, inside the window, in the text colour of the app', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  for (const [button, name] of [
    [page.getByRole('tabpanel', { name: 'Elements' }).getByRole('button', { name: /^Fill colour: / }), 'Fill colour'],
    [trigger(page, 'Fill'), 'Fill'],
  ] as const) {
    await button.click();
    const seen = await popover(page, name).evaluate(async (node) => {
      await Promise.all(node.getAnimations().map((animation) => animation.finished));
      const { left, right, top, bottom } = node.getBoundingClientRect();
      return { left, right, top, bottom, width: window.innerWidth, height: window.innerHeight, colour: getComputedStyle(node).color, appColour: getComputedStyle(document.body).color };
    });
    const box = await button.evaluate((node) => {
      const { left, top, bottom } = node.getBoundingClientRect();
      return { left, top, bottom };
    });
    // On the button's left edge, or moved only as far as keeps it 8 px inside the window; 6 px under the button or over it.
    expect(seen.left, name).toBeCloseTo(Math.min(box.left, seen.width - (seen.right - seen.left) - 8), 0);
    expect(Math.min(Math.abs(seen.top - box.bottom - 6), Math.abs(box.top - seen.bottom - 6)), name).toBeLessThan(1);
    expect(seen.left, name).toBeGreaterThanOrEqual(0);
    expect(seen.top, name).toBeGreaterThanOrEqual(0);
    expect(seen.right, name).toBeLessThanOrEqual(seen.width);
    expect(seen.bottom, name).toBeLessThanOrEqual(seen.height);
    expect(seen.colour, name).toBe(seen.appColour);
    await page.keyboard.press('Escape');
  }
});
