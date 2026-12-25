import type { Page } from '@playwright/test';

/** Sends a mouse move with no button pressed, as a pointer the test does not drive (such as a virtual display's own) can in the middle of a drag. */
export const strayMove = async (page: Page, point: { x: number; y: number }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none', buttons: 0 });
  await cdp.detach();
};

/** A point near the canvas's top-left corner, clear of the slides at the fitted zoom. */
export const canvasCorner = async (page: Page) => {
  const box = await page.locator('main.canvas').boundingBox();
  if (!box) throw new Error('no canvas');
  return { x: box.x + 30, y: box.y + 30 };
};
