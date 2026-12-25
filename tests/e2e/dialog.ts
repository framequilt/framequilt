import { expect, type Page } from '@playwright/test';

/** Keeps the next close event of the open dialog from the page; the dialog sends it a frame after it closes, so a slow frame delivers it late. */
export const holdClose = (page: Page) =>
  page.evaluate(() => {
    const dialog = document.querySelector('dialog[open]');
    if (!(dialog instanceof HTMLDialogElement)) throw new Error('no open dialog');
    const hold = (event: Event): void => {
      if (event.target !== dialog) return;
      event.stopImmediatePropagation();
      window.removeEventListener('close', hold, true);
      dialog.dataset.closeHeld = 'true';
    };
    window.addEventListener('close', hold, true);
  });

/** Waits for the held close event, then sends it; given a button label, clicks that button first in the same task, before the page renders the click. */
export const sendHeldClose = async (page: Page, reopenWith?: string) => {
  await expect(page.locator('dialog[data-close-held]')).toHaveCount(1);
  await page.evaluate((label) => {
    const dialog = document.querySelector<HTMLDialogElement>('dialog[data-close-held]');
    if (!dialog) throw new Error('no held close');
    if (label) {
      const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
      if (!button) throw new Error(`no button ${label}`);
      button.click();
    }
    delete dialog.dataset.closeHeld;
    dialog.dispatchEvent(new Event('close'));
    return new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
  }, reopenWith);
};
