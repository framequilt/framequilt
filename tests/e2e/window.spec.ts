import { rm } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { launch, type Launched } from './launch';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
});

test('restores the window size after a relaunch', async () => {
  const first = await launch();
  await first.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1150, 720);
  });
  await first.app.close();

  launched = await launch([], first.userData);
  await launched.page.waitForLoadState();
  const size = await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getSize());
  expect(size).toEqual([1150, 720]);
});
