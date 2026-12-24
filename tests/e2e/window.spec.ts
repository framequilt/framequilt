import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { fitWindowBounds, minWindowSize } from '../../src/main/window-bounds';
import type { Settings } from '../../src/shared/ipc';
import { launch, type Launched } from './launch';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
});

// The expected bounds come from the app's own fit to the real displays, so the test holds on displays smaller than the window.
test('restores the saved window bounds after a relaunch', async () => {
  const first = await launch();
  const closedBounds = await first.app.evaluate(({ BrowserWindow, screen }, size) => {
    const window = BrowserWindow.getAllWindows()[0];
    const area = screen.getPrimaryDisplay().workArea;
    window?.setBounds({ x: area.x, y: area.y, ...size });
    return window?.getNormalBounds();
  }, minWindowSize);
  await first.app.close();
  const { window: saved } = JSON.parse(await readFile(join(first.userData, 'settings.json'), 'utf8')) as Settings;
  expect(saved).toEqual({ ...closedBounds, maximized: false });

  launched = await launch([], first.userData);
  const displays = await launched.app.evaluate(({ screen }) => ({
    workAreas: screen.getAllDisplays().map((display) => display.workArea),
    primary: screen.getPrimaryDisplay().workArea,
  }));
  const expected = fitWindowBounds(saved, displays.workAreas, displays.primary);
  // If the saved and default bounds fitted the same, a restore that ignored the saved state would pass unseen.
  expect(expected).not.toEqual(fitWindowBounds(undefined, displays.workAreas, displays.primary));
  const restored = await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getNormalBounds());
  expect(restored).toEqual(expected);
});
