import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { fitWindowBounds, minWindowSize } from '../../src/main/window-bounds';
import type { Settings } from '../../src/shared/ipc';
import en from '../../src/shared/locales/en.json' with { type: 'json' };
import { close, launch, type Bridge, type Launched } from './launch';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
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

const startBreaker = join(import.meta.dirname, 'start-breaker.js');

for (const [fault, failure] of [
  ['start throws', /closed|crashed/],
  // The launcher lets the app end by itself before it reports; an app that it had to stop reads as alive.
  ['page process ends', /(closed|crashed)[\s\S]*main process \d+: exited with code 1, signal null/],
] as const) {
  test(`says that it could not start, and ends, when the ${fault} before the window is shown`, async () => {
    const userData = await realpath(await mkdtemp(join(tmpdir(), 'framequilt-e2e-')));
    const box = join(userData, 'error-box.txt');
    try {
      await expect(launch([], userData, { preload: startBreaker, env: { START_FAULT: fault, START_BOX: box } })).rejects.toThrow(failure);
      await expect.poll(() => readFile(box, 'utf8').catch(() => '')).toBe(`${en['error.start.title']}\n${en['error.start.body']}`);
    } finally {
      await rm(userData, { recursive: true, force: true, maxRetries: 5 });
    }
  });
}

test('says that the window could not open, and ends with its saves on disk, when the page process of a reopened window ends before it is shown', async () => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'framequilt-e2e-')));
  const box = join(folder, 'error-box.txt');
  try {
    launched = await launch([], undefined, { preload: startBreaker, env: { START_FAULT: 'reopened page process ends', START_BOX: box } });
    const { app, page, userData } = launched;
    const child = app.process();
    const ended = new Promise((resolve) => child.once('exit', resolve));
    await page.evaluate(() => {
      void (window as unknown as Bridge).framequilt.setSettings({ appearance: 'dark' });
    });
    // Reopened in the same turn, as without a window the app quits by itself on some systems.
    await app.evaluate(({ app: electronApp, BrowserWindow }) => {
      const editor = BrowserWindow.getAllWindows()[0];
      editor?.once('closed', () => electronApp.emit('activate'));
      editor?.close();
    });
    await ended;
    expect(await readFile(box, 'utf8')).toBe(`${en['error.reopen.title']}\n${en['error.start.body']}`);
    expect(JSON.parse(await readFile(join(userData, 'settings.json'), 'utf8'))).toMatchObject({ appearance: 'dark' });
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('shows the window after a while when its first frame never comes', async () => {
  launched = await launch([], undefined, { preload: startBreaker, env: { START_FAULT: 'no first frame' } });
  const { app } = launched;
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible()), { timeout: 20_000 }).toBe(true);
  // Without this, a window shown by its first frame would pass as well.
  expect(await app.evaluate(() => Reflect.get(globalThis, 'firstFrameHeld') as unknown)).toBe(true);
});
