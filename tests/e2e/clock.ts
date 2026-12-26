import type { Page } from '@playwright/test';

/** Stops the page clock, so inputs sent after this are no time apart until the test moves the clock on with `page.clock.runFor`. */
export const pauseClock = async (page: Page): Promise<void> => {
  await page.clock.install({ time: 0 });
  // An hour ahead, so the pause never lands behind the fake time however slowly the runner got here.
  await page.clock.pauseAt(3_600_000);
};
