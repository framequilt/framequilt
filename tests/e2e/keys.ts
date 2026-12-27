import type { Page } from '@playwright/test';

/** Holds a key down for four key-down events, the last three marked as repeats, then releases it. */
export const holdKey = async (page: Page, key: string): Promise<void> => {
  for (let count = 0; count < 4; count += 1) await page.keyboard.down(key);
  await page.keyboard.up(key);
};
