import { expect, test, type Page } from '@playwright/test';
import { pauseClock } from './clock';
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

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });
const field = (page: Page, name: string) => inspector(page).getByRole('spinbutton', { name, exact: true });
const layers = async (page: Page) => (await editorStore(page)).evaluate((store) => store.getState().project.slides[0]?.layers ?? []);
const undo = (page: Page) => page.getByRole('button', { name: /^Undo/ });

const addShapes = async (page: Page, ...names: ('Rectangle' | 'Ellipse')[]) => {
  await page.getByRole('tab', { name: 'Elements' }).click();
  for (const name of names) await page.getByRole('button', { name }).click();
};

test('shows the empty state with nothing selected and the fields with a layer selected', async () => {
  launched = await launch();
  const { page } = launched;
  await expect(inspector(page).getByText('Nothing selected')).toBeVisible();
  await addShapes(page, 'Rectangle');
  await expect(inspector(page).getByText('Nothing selected')).toBeHidden();
  await expect(inspector(page).getByText('One shape selected')).toBeVisible();
  const [rect] = await layers(page);
  await expect(field(page, 'Width')).toHaveValue(String(rect?.w));
});

test('resizes and rotates from the keyboard, one undo step per typed value', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const [before] = await layers(page);
  await field(page, 'Width').fill('300');
  await page.keyboard.press('Enter');
  await field(page, 'Height').fill('200px');
  await page.keyboard.press('Tab');
  await field(page, 'Rotation').focus();
  await pauseClock(page);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+ArrowUp');
  const [after] = await layers(page);
  expect(after).toMatchObject({ w: 300, h: 200, rotation: 11 });
  await expect(undo(page)).toHaveAccessibleName('Undo Rotate');
  await undo(page).click();
  expect((await layers(page))[0]?.rotation).toBe(0);
  await undo(page).click();
  expect((await layers(page))[0]).toMatchObject({ w: 300, h: before?.h });
  await undo(page).click();
  expect((await layers(page))[0]).toMatchObject({ w: before?.w });
  await field(page, 'Rotation').fill('270');
  await page.keyboard.press('Enter');
  expect((await layers(page))[0]?.rotation).toBe(-90);
  await expect(field(page, 'Rotation')).toHaveValue('-90');
});

test('drags a field label as one undo step, resets on double-click and clamps to the range', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const label = inspector(page).locator('label', { hasText: /^Opacity$/ });
  const box = await label.boundingBox();
  if (!box) throw new Error('no label');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) await page.mouse.move(box.x + box.width / 2 - step * 4, box.y + box.height / 2);
  await page.mouse.up();
  await expect(field(page, 'Opacity')).toHaveValue('80');
  await expect(inspector(page).getByRole('slider', { name: 'Opacity slider', exact: true })).toHaveValue('80');
  await undo(page).click();
  expect((await layers(page))[0]?.opacity).toBe(1);
  await field(page, 'Opacity').fill('250');
  await page.keyboard.press('Enter');
  expect((await layers(page))[0]?.opacity).toBe(1);
  await field(page, 'Opacity').fill('40');
  await page.keyboard.press('Enter');
  await label.dblclick();
  await expect(field(page, 'Opacity')).toHaveValue('100');
  await field(page, 'Rotation').focus();
  await field(page, 'Rotation').hover();
  await page.mouse.wheel(0, -100);
  await expect(field(page, 'Rotation')).toHaveValue('1');
  // Shift turns the wheel sideways on macOS; the step still counts, ten at a time.
  await page.keyboard.down('Shift');
  await page.mouse.wheel(-100, 0);
  await page.keyboard.up('Shift');
  await expect(field(page, 'Rotation')).toHaveValue('11');
});

// The move without a button releases pointer capture, and the last steps leave the label.
test('keeps a field label drag to its full distance when a move without a pressed button arrives in the middle', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const box = await inspector(page).locator('label', { hasText: /^Opacity$/ }).boundingBox();
  if (!box) throw new Error('no label');
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) {
    await page.mouse.move(start.x - step * 4, start.y);
    if (step === 5) await strayMove(page, await canvasCorner(page));
  }
  await page.mouse.up();
  await expect(field(page, 'Opacity')).toHaveValue('80');
  await undo(page).click();
  expect((await layers(page))[0]?.opacity).toBe(1);
});

// The browser ends its own drag of a slider at a move without a button; right after the press it has not even begun one.
for (const step of [0, 2])
  test(`keeps a slider drag to its full distance when a move without a pressed button arrives after step ${String(step)} of 5`, async () => {
    launched = await launch();
    const { page } = launched;
    await addShapes(page, 'Rectangle');
    const box = await inspector(page).getByRole('slider', { name: 'Opacity slider' }).boundingBox();
    if (!box) throw new Error('no slider');
    const y = box.y + box.height / 2;
    const [from, to] = [box.x + box.width - 8, box.x + box.width / 2];
    await page.mouse.move(from, y);
    await page.mouse.down();
    if (step === 0) await strayMove(page, await canvasCorner(page));
    for (let moved = 1; moved <= 5; moved += 1) {
      await page.mouse.move(from + ((to - from) * moved) / 5, y);
      if (moved === step) await strayMove(page, await canvasCorner(page));
    }
    await page.mouse.up();
    await expect(field(page, 'Opacity')).toHaveValue('50');
    // The pointer is free again.
    await page.mouse.move(box.x + 8, y);
    await expect(field(page, 'Opacity')).toHaveValue('50');
    await undo(page).click();
    expect((await layers(page))[0]?.opacity).toBe(1);
  });

const opacitySlider = async (page: Page) => {
  const box = await inspector(page).getByRole('slider', { name: 'Opacity slider' }).boundingBox();
  if (!box) throw new Error('no slider');
  return { left: box.x, right: box.x + box.width, middle: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test('starts no slider drag from a press with the right button', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const { right, middle, y } = await opacitySlider(page);
  await page.mouse.move(right - 8, y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(middle, y, { steps: 3 });
  await page.mouse.up({ button: 'right' });
  await expect(field(page, 'Opacity')).toHaveValue('100');
  // The other mouse calls always send a move before a release at a new place.
  await page.mouse.move(right - 8, y);
  await page.mouse.down({ button: 'right' });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: middle, y, button: 'right', clickCount: 1 });
  await expect(field(page, 'Opacity')).toHaveValue('100');
});

test('keeps an arrow key right after a slider drag as an undo step of its own', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const { right, middle, y } = await opacitySlider(page);
  await page.mouse.move(right - 8, y);
  await page.mouse.down();
  await page.mouse.move(middle, y, { steps: 5 });
  await page.mouse.up();
  await expect(field(page, 'Opacity')).toHaveValue('50');
  await page.keyboard.press('ArrowRight');
  await expect(field(page, 'Opacity')).toHaveValue('51');
  await undo(page).click();
  await expect(field(page, 'Opacity')).toHaveValue('50');
  await undo(page).click();
  await expect(field(page, 'Opacity')).toHaveValue('100');
});

test('ends a slider drag when the left button is let go while the right one is still down', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const { left, right, middle, y } = await opacitySlider(page);
  await page.mouse.move(right - 8, y);
  await page.mouse.down();
  await strayMove(page, await canvasCorner(page));
  await page.mouse.move(middle, y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.up();
  await page.mouse.move(left + 8, y);
  await page.mouse.up({ button: 'right' });
  await expect(field(page, 'Opacity')).toHaveValue('50');
});

test('ends a slider drag whose release never arrived at the next press', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const { left, right, middle, y } = await opacitySlider(page);
  const summary = await inspector(page).getByText('One shape selected').boundingBox();
  if (!summary) throw new Error('no summary');
  const elsewhere = summary.y + summary.height / 2;
  await page.mouse.move(right - 8, y);
  await page.mouse.down();
  await strayMove(page, await canvasCorner(page));
  await page.mouse.move(middle, elsewhere);
  await expect(field(page, 'Opacity')).toHaveValue('50');
  await strayMove(page, await canvasCorner(page));
  await page.mouse.down();
  await page.mouse.move(left + 8, elsewhere);
  await page.mouse.up();
  await expect(field(page, 'Opacity')).toHaveValue('50');
});

test('drags a right-to-left slider to the same value when a move without a pressed button follows the press', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await page.evaluate(() => {
    document.documentElement.dir = 'rtl';
  });
  const { left, middle, y } = await opacitySlider(page);
  const drag = async (stray: boolean): Promise<string> => {
    await page.mouse.move(left + 8, y);
    await page.mouse.down();
    if (stray) await strayMove(page, await canvasCorner(page));
    await page.mouse.move((left + middle) / 2, y, { steps: 3 });
    await page.mouse.up();
    const value = await field(page, 'Opacity').inputValue();
    await undo(page).click();
    await expect(field(page, 'Opacity')).toHaveValue('100');
    return value;
  };
  const native = await drag(false);
  expect(Number(native)).toBeGreaterThan(50);
  expect(await drag(true)).toBe(native);
});

test('takes the value at the place of the release when the moves of a slider drag before it were lost', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const { right, middle, y } = await opacitySlider(page);
  await page.mouse.move(right - 8, y);
  await page.mouse.down();
  await strayMove(page, await canvasCorner(page));
  // The other mouse calls always send a move before a release at a new place.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: middle, y, button: 'left', clickCount: 1 });
  await expect(field(page, 'Opacity')).toHaveValue('50');
});

test('keeps the values of a fractional slider at two decimals when a move without a pressed button follows the press', async () => {
  launched = await launch();
  const { page } = launched;
  await page.getByRole('tab', { name: 'Text' }).click();
  await page.getByRole('button', { name: 'Add text' }).click();
  const lineHeight = page.getByRole('slider', { name: 'Line height slider' });
  await lineHeight.scrollIntoViewIfNeeded();
  const box = await lineHeight.boundingBox();
  if (!box) throw new Error('no slider');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await strayMove(page, await canvasCorner(page));
  const values: number[] = [];
  for (let tenth = 1; tenth <= 9; tenth += 1) {
    await page.mouse.move(box.x + (box.width * tenth) / 10, y);
    const [layer] = await layers(page);
    if (layer?.type !== 'text') throw new Error('no text');
    values.push(layer.lineHeight);
  }
  await page.mouse.up();
  expect(new Set(values).size).toBe(9);
  expect(values).toEqual(values.map((value) => Number(value.toFixed(2))));
});

test('ends a slider drag and stops listening when the slider leaves the page', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const { right, middle, y } = await opacitySlider(page);
  const cdp = await page.context().newCDPSession(page);
  const pointerListeners = async (): Promise<string[]> => {
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'window' });
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId ?? '' });
    return listeners.map(({ type }) => type).filter((type) => type.startsWith('pointer')).sort();
  };
  const resting = await pointerListeners();
  await page.mouse.move(right - 8, y);
  await page.mouse.down();
  await strayMove(page, await canvasCorner(page));
  await page.mouse.move(middle, y);
  await expect(field(page, 'Opacity')).toHaveValue('50');
  expect(await pointerListeners()).not.toEqual(resting);
  await (await editorStore(page)).evaluate((store) => { store.dispatch({ type: 'clearSelection' }); });
  await expect(inspector(page).getByText('Nothing selected')).toBeVisible();
  expect(await pointerListeners()).toEqual(resting);
  const before = await layers(page);
  await page.mouse.move(right - 8, y, { steps: 3 });
  await page.mouse.up();
  expect(await layers(page)).toEqual(before);
});

test('shows mixed values for several layers and applies a typed value to all of them', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle', 'Ellipse');
  const store = await editorStore(page);
  await store.evaluate((editor) => {
    const [a] = editor.getState().project.slides[0]?.layers ?? [];
    if (a) editor.dispatch({ type: 'resizeLayer', layerId: a.id, x: a.x, y: a.y, w: a.w + 50, h: a.h });
  });
  await page.keyboard.press(`${mod}+a`);
  await expect(inspector(page).getByText('2 layers selected')).toBeVisible();
  await expect(field(page, 'Width')).toHaveAttribute('placeholder', 'Mixed');
  await expect(field(page, 'Width')).toHaveValue('');
  await field(page, 'Width').fill('120');
  await page.keyboard.press('Enter');
  expect((await layers(page)).map((layer) => layer.w)).toEqual([120, 120]);
  await expect(field(page, 'Width')).toHaveValue('120');
  await undo(page).click();
  expect(new Set((await layers(page)).map((layer) => layer.w)).size).toBe(2);
});

test('renames a layer from the name field', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Ellipse');
  const name = inspector(page).getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('Sun');
  await page.keyboard.press('Enter');
  expect((await layers(page))[0]?.name).toBe('Sun');
  await expect(undo(page)).toHaveAccessibleName('Undo Rename layer');
});

test('keeps the editor keys working after the opacity slider is dragged', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const slider = inspector(page).getByRole('slider', { name: 'Opacity slider' });
  const box = await slider.boundingBox();
  if (!box) throw new Error('no slider');
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
  await expect(slider).toBeFocused();
  const clicked = (await layers(page))[0];
  expect(clicked?.opacity).toBeLessThan(1);
  // The slider keeps its own arrow keys; they do not nudge the layer.
  await page.keyboard.press('ArrowRight');
  const stepped = (await layers(page))[0];
  expect(stepped?.x).toBe(clicked?.x);
  expect(stepped?.opacity).toBeGreaterThan(clicked?.opacity ?? 1);
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  expect((await layers(page))[0]?.opacity).toBe(1);
  await page.keyboard.press(`${mod}+d`);
  expect(await layers(page)).toHaveLength(2);
  await page.keyboard.press(`${mod}+c`);
  await page.keyboard.press(`${mod}+v`);
  expect(await layers(page)).toHaveLength(3);
  await expect.poll(() => launched?.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('edit.undo')?.enabled)).toBe(true);
  await launched.app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()?.getMenuItemById('edit.undo')?.click();
  });
  await expect.poll(async () => (await layers(page)).length).toBe(2);
});

for (const theme of ['dark', 'light'] as const) {
  test(`keeps the Mixed placeholder of the name field at 4.5:1 contrast or more in ${theme}`, async () => {
    launched = await launch();
    const { page } = launched;
    await page.emulateMedia({ colorScheme: theme });
    await addShapes(page, 'Rectangle', 'Ellipse');
    await page.keyboard.press(`${mod}+a`);
    const input = inspector(page).getByRole('textbox', { name: 'Name', exact: true });
    await expect(input).toHaveAttribute('placeholder', 'Mixed');
    const ratio = await input.evaluate((node) => {
      const rgb = (colour: string): number[] => (colour.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const luminance = ([r = 0, g = 0, b = 0]: number[]): number => {
        const channel = (value: number): number => {
          const c = value / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      };
      let back: Element | null = node;
      while (back && getComputedStyle(back).backgroundColor === 'rgba(0, 0, 0, 0)') back = back.parentElement;
      const [high, low] = [luminance(rgb(getComputedStyle(node, '::placeholder').color)), luminance(rgb(getComputedStyle(back ?? document.body).backgroundColor))].sort((a, b) => b - a);
      return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
    });
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });
}

for (const theme of ['dark', 'light'] as const) {
  test(`keeps a pressed flip button at 4.5:1 for its icon and 3:1 for its border at rest, on hover and with focus in ${theme}`, async () => {
    launched = await launch();
    const { page } = launched;
    await page.emulateMedia({ colorScheme: theme });
    await addShapes(page, 'Rectangle');
    const flip = inspector(page).getByRole('button', { name: 'Flip horizontal' });
    await flip.click();
    await expect(flip).toHaveAttribute('aria-pressed', 'true');
    const measure = async (state: string) => {
      // The colour transitions of the button end within this, unless a slow machine starts one late.
      await page.waitForTimeout(350);
      await expect
        .poll(() =>
          flip.evaluate((node) => {
            // Reading a style starts a transition that still waits for a frame.
            getComputedStyle(node).getPropertyValue('color');
            return node.getAnimations().length;
          }),
        )
        .toBe(0);
      return flip.evaluate((node, name) => {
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
        const backOf = (start: Element | null): string => {
          let back = start;
          while (back && getComputedStyle(back).backgroundColor === 'rgba(0, 0, 0, 0)') back = back.parentElement;
          return getComputedStyle(back ?? document.body).backgroundColor;
        };
        const style = getComputedStyle(node);
        return { state: name, icon: contrast(style.color, backOf(node)), border: contrast(style.borderTopColor, backOf(node.parentElement)), look: `${style.color} ${style.backgroundColor} ${style.borderTopColor}` };
      }, state);
    };
    await page.mouse.move(0, 0);
    await flip.blur();
    const rest = await measure('rest');
    await flip.hover();
    const hover = await measure('hover');
    await page.mouse.move(0, 0);
    await flip.focus();
    const focus = await measure('focus');
    console.log(`${theme}: ${JSON.stringify([rest, hover, focus])}`);
    for (const entry of [rest, hover, focus]) {
      expect(entry.icon, entry.state).toBeGreaterThanOrEqual(4.5);
      expect(entry.border, entry.state).toBeGreaterThanOrEqual(3);
    }
    expect(hover.look).toBe(rest.look);
  });
}

test('flips the selection horizontally and vertically, one undo step per press', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const horizontal = inspector(page).getByRole('button', { name: 'Flip horizontal' });
  const vertical = inspector(page).getByRole('button', { name: 'Flip vertical' });
  await expect(horizontal).toHaveAttribute('aria-pressed', 'false');
  await horizontal.click();
  await expect(horizontal).toHaveAttribute('aria-pressed', 'true');
  await vertical.click();
  await expect(vertical).toHaveAttribute('aria-pressed', 'true');
  expect((await layers(page))[0]).toMatchObject({ flipX: true, flipY: true });
  await expect(undo(page)).toHaveAccessibleName('Undo Flip vertical');
  await undo(page).click();
  await expect(vertical).toHaveAttribute('aria-pressed', 'false');
  expect((await layers(page))[0]).toMatchObject({ flipX: true });
  expect((await layers(page))[0]?.flipY).toBeUndefined();
  await undo(page).click();
  await expect(horizontal).toHaveAttribute('aria-pressed', 'false');
  expect((await layers(page))[0]?.flipX).toBeUndefined();
  await horizontal.click();
  await horizontal.click();
  expect((await layers(page))[0]?.flipX).toBe(false);
});

test('takes the focus itself when Delete on one of its buttons removes the layer it shows', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle', 'Ellipse');
  await inspector(page).getByRole('button', { name: 'Flip horizontal' }).focus();
  await holdKey(page, 'Delete');
  await page.keyboard.press('Delete');
  expect(await layers(page)).toHaveLength(1);
  await expect(inspector(page)).toBeFocused();
});

test('takes the focus itself when Escape on one of its buttons clears the selection, and lets Delete remove what is selected next', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle', 'Ellipse');
  await inspector(page).getByRole('button', { name: 'Flip horizontal' }).focus();
  await page.keyboard.press('Escape');
  await expect(inspector(page)).toBeFocused();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await layers(page)).length).toBe(0);
});

test('changes a focused field under the pointer with the wheel, one undo step per wheel run', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await field(page, 'Rotation').focus();
  await field(page, 'Rotation').hover();
  await pauseClock(page);
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await expect(field(page, 'Rotation')).toHaveValue('2');
  await undo(page).click();
  expect((await layers(page))[0]?.rotation).toBe(0);
});

test('leaves a sideways wheel and a pinch on a focused field to the page, changing nothing', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await field(page, 'Rotation').focus();
  for (const init of [{ deltaX: -100 }, { deltaX: 100 }, { deltaY: -100, ctrlKey: true }]) {
    const cancelled = await field(page, 'Rotation').evaluate((node, options) => {
      const event = new WheelEvent('wheel', { ...options, bubbles: true, cancelable: true });
      node.dispatchEvent(event);
      return event.defaultPrevented;
    }, init);
    expect(cancelled).toBe(false);
  }
  await expect(field(page, 'Rotation')).toHaveValue('0');
  expect((await layers(page))[0]?.rotation).toBe(0);
});

test('changes nothing when the wheel turns elsewhere while a field has focus', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await field(page, 'Rotation').focus();
  await inspector(page).getByRole('textbox', { name: 'Name' }).hover();
  await page.mouse.wheel(0, -100);
  await expect(field(page, 'Rotation')).toBeFocused();
  expect((await layers(page))[0]?.rotation).toBe(0);
});

test('steps the slider part with the wheel only while it has focus', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const slider = inspector(page).getByRole('slider', { name: 'Opacity slider' });
  await slider.hover();
  await page.mouse.wheel(0, 100);
  expect((await layers(page))[0]?.opacity).toBe(1);
  await slider.focus();
  // On a small screen the turn above scrolled the inspector, so the pointer goes back onto the slider.
  await slider.hover();
  await pauseClock(page);
  await page.mouse.wheel(0, 100);
  await page.mouse.wheel(0, 100);
  await expect(field(page, 'Opacity')).toHaveValue('98');
  await undo(page).click();
  expect((await layers(page))[0]?.opacity).toBe(1);
});

// At the smallest window the inspector is a short sheet whose fields scroll.
const scrollingInspector = async (): Promise<Page> => {
  launched = await launch();
  const { app, page } = launched;
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1100, 700);
  });
  await page.getByRole('tab', { name: 'Text' }).click();
  await page.getByRole('button', { name: 'Add text' }).click();
  await expect.poll(() => inspector(page).evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(20);
  return page;
};
const geometry = async (page: Page) => (await layers(page)).map(({ x, y, w, h, rotation, opacity }) => ({ x, y, w, h, rotation, opacity }));
const wheelTicks = async (page: Page, ticks: number, gapMs: number) => {
  for (let tick = 0; tick < ticks; tick += 1) {
    await page.mouse.wheel(0, 40);
    await page.waitForTimeout(gapMs);
  }
};

test('scrolls the panel and changes nothing when the wheel turns over a field without focus', async () => {
  const page = await scrollingInspector();
  const before = await geometry(page);
  const box = await field(page, 'Opacity').boundingBox();
  if (!box) throw new Error('no field');
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await wheelTicks(page, 6, 16);
  await expect.poll(() => inspector(page).evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  expect(await geometry(page)).toEqual(before);
});

for (const gapMs of [16, 120, 300, 700]) {
  test(`changes no field while a scroll that started on another field passes over fields, ${String(gapMs)} ms between ticks`, async () => {
    const page = await scrollingInspector();
    const before = await geometry(page);
    const name = await inspector(page).getByRole('textbox', { name: 'Name' }).boundingBox();
    if (!name) throw new Error('no name field');
    await page.mouse.move(name.x + 40, name.y + name.height - 3);
    await wheelTicks(page, 5, gapMs);
    await expect.poll(() => inspector(page).evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    expect(await geometry(page)).toEqual(before);
  });
}

test('steps the opacity slider by ten with Shift, jumps to the ends with Home and End, resets on double-click and announces the unit', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  const slider = inspector(page).getByRole('slider', { name: 'Opacity slider' });
  await slider.focus();
  await pauseClock(page);
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(field(page, 'Opacity')).toHaveValue('90');
  await expect(slider).toHaveAttribute('aria-valuetext', '90 %');
  await page.keyboard.press('ArrowLeft');
  await expect(field(page, 'Opacity')).toHaveValue('89');
  // The key run is one undo step.
  await undo(page).click();
  expect((await layers(page))[0]?.opacity).toBe(1);
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(field(page, 'Opacity')).toHaveValue('0');
  await page.keyboard.press('End');
  await expect(field(page, 'Opacity')).toHaveValue('100');
  await slider.focus();
  await page.keyboard.press('Shift+ArrowDown');
  await expect(field(page, 'Opacity')).toHaveValue('90');
  await slider.dblclick();
  await expect(field(page, 'Opacity')).toHaveValue('100');
});

test('makes two undo steps of two arrow presses further apart than one key run', async () => {
  launched = await launch();
  const { page } = launched;
  await addShapes(page, 'Rectangle');
  await field(page, 'Rotation').focus();
  await pauseClock(page);
  await page.keyboard.press('ArrowUp');
  await page.clock.runFor(600);
  await page.keyboard.press('ArrowUp');
  await expect(field(page, 'Rotation')).toHaveValue('2');
  await undo(page).click();
  expect((await layers(page))[0]?.rotation).toBe(1);
});
