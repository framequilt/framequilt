import { expect, type Page } from '@playwright/test';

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
