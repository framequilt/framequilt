import { writeFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';

/** Resolves after two animation frames, once the page has laid out and painted the last change. */
export const settle = (page: Page) =>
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

/** The interface fonts that the fit tests run with. The wide one stands in for the widest system fonts, as their widths differ between systems. */
export const interfaceFonts = [
  { font: undefined, suffix: '' },
  { font: "'Arial Black', monospace", suffix: ', in a wide font' },
] as const;

export const setInterfaceFont = (page: Page, font: string | undefined): Promise<void> =>
  page.evaluate((family) => {
    if (family !== undefined) document.documentElement.style.setProperty('--font-ui', family);
  }, font);

/** The width of the shown text, or of the placeholder, of each number field against its box, and the place of each part. In a `wide`
 * font a label may be cut where it does not fit beside the shown value; only then may a field also move. */
export const fieldParts = (fields: Locator, wide: boolean) =>
  fields.evaluateAll((boxes, wide) =>
    boxes.map((box) => {
      const [label, input] = [box.querySelector('label'), box.querySelector('input')];
      if (!label || !input) throw new Error('no field');
      const widthOf = (shown: string, { font, fontVariantNumeric }: CSSStyleDeclaration) => {
        const text = document.createElement('span');
        text.textContent = shown;
        Object.assign(text.style, { position: 'absolute', whiteSpace: 'pre', font, fontVariantNumeric });
        box.append(text);
        const { width } = text.getBoundingClientRect();
        text.remove();
        return width;
      };
      const needed = widthOf(input.value || input.placeholder, getComputedStyle(input, input.value ? null : '::placeholder'));
      // The scrollWidth of a label that is already cut is more than the whole label needs.
      const labelStyle = getComputedStyle(label);
      const whole = Math.max(parseFloat(labelStyle.minWidth), widthOf(label.textContent, labelStyle) + parseFloat(labelStyle.paddingLeft) + parseFloat(labelStyle.paddingRight));
      const unit = box.querySelector('.number-unit')?.getBoundingClientRect().width ?? 0;
      const tight = wide && whole + needed + unit > box.clientWidth;
      // An input that is as wide as its text has a fraction of a pixel that clientWidth rounds away.
      const room = wide ? input.getBoundingClientRect().width + 0.1 : input.clientWidth;
      const places = [...box.children].map((part) => [part.getBoundingClientRect().left, part.getBoundingClientRect().width]);
      return { name: label.textContent, cut: [...(!tight && label.scrollWidth > label.clientWidth ? ['label'] : []), ...(needed > room ? [input.value || input.placeholder] : [])], places: tight ? null : places };
    }),
    wide,
  );

/** Waits until the current slide's picture is drawn for the zoom shown; until then it is a scaled copy whose box still changes by a fraction of a pixel. */
export const zoomSettled = async (page: Page) => {
  const drawnForZoom = () =>
    page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('[role="option"][aria-current="true"] canvas');
      const frame = canvas?.parentElement?.getBoundingClientRect();
      // A settled picture is shown at its backing size divided by the pixel ratio.
      return !!canvas && !!frame && canvas.width > 0 && Math.abs(canvas.width - frame.width * window.devicePixelRatio) < 0.5;
    });
  await expect.poll(drawnForZoom, { message: 'the current slide picture is drawn for the zoom shown' }).toBe(true);
  await settle(page);
};

/** Waits until the PNG data URL that `read` gives is exactly `wanted`. A failure attaches the last picture read and the wanted one. */
export const expectPicture = async (read: () => Promise<string>, wanted: string, message: string): Promise<void> => {
  let seen = '';
  try {
    // toBe on the URLs themselves builds a text diff at each early read, which can outlast the poll.
    await expect.poll(async () => (seen = await read()) === wanted, { message }).toBe(true);
  } catch (error) {
    for (const [name, url] of [['last picture read', seen], ['wanted picture', wanted]] as const) {
      // As a file, so the list reporter prints where it is; it does not name a picture attached as a body.
      const path = test.info().outputPath(`${name}.png`);
      await writeFile(path, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
      await test.info().attach(name, { path, contentType: 'image/png' });
    }
    throw error;
  }
};

// Runs in the page, so it must not use anything from this module.
const countRedraws = (): void => {
  const page = window as unknown as { redraws: number };
  const sizes = new WeakMap<HTMLCanvasElement, string>();
  const sizeOf = (canvas: HTMLCanvasElement) => `${String(canvas.width)}x${String(canvas.height)}`;
  page.redraws = 0;
  for (const canvas of document.querySelectorAll<HTMLCanvasElement>('canvas.slide-canvas[data-renders]')) sizes.set(canvas, sizeOf(canvas));
  new MutationObserver((draws) => {
    for (const { target } of draws) {
      const canvas = target as HTMLCanvasElement;
      const size = sizeOf(canvas);
      if (sizes.get(canvas) === size) page.redraws += 1;
      sizes.set(canvas, size);
    }
  }).observe(document, { subtree: true, attributeFilter: ['data-renders'] });
};

/** Counts, from now on and after a reload, the slide draws that keep the picture size of the draw before. Only the project asks for
 * those: a draw for a new window size, which can come at any time, always changes the size. */
export const recordRedraws = async (page: Page): Promise<() => Promise<number>> => {
  await page.clock.install();
  await page.addInitScript(countRedraws);
  await page.evaluate(countRedraws);
  return async () => {
    // Runs the page's timers ahead, so a draw that one of them still holds back is counted too.
    await page.clock.runFor(1000);
    await settle(page);
    return page.evaluate(() => (window as unknown as { redraws: number }).redraws);
  };
};
