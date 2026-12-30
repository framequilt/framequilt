import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { SavedElement } from '../../src/shared/ipc';
import { type Bridge, close, launch, type Launched } from './launch';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
});

test('keeps a changed setting after a relaunch', async () => {
  const first = await launch();
  const set = await first.page.evaluate(() => (window as unknown as Bridge).framequilt.setSettings({ appearance: 'dark' }));
  // The app may have saved its window position already; any other entry here is a fault.
  expect(set.ok && { ...set.value, window: undefined }).toEqual({ appearance: 'dark', language: 'en' });
  expect(await first.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('dark');
  await first.app.close();

  launched = await launch([], first.userData);
  const got = await launched.page.evaluate(() => (window as unknown as Bridge).framequilt.getSettings());
  expect(got).toMatchObject({ ok: true, value: { appearance: 'dark', language: 'en' } });
  expect(await launched.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('dark');
});

test('keeps an element whose save is still being written when the app quits', async () => {
  launched = await launch();
  const { app, page, userData } = launched;
  // The last step of a write takes a while, as on a slow disk.
  await app.evaluate(() => {
    const files = process.getBuiltinModule('node:fs/promises');
    const rename = files.rename;
    files.rename = async (from, to) => {
      if (String(to).endsWith('mine.json')) await new Promise((resolve) => setTimeout(resolve, 1000));
      await rename(from, to);
    };
    process.getBuiltinModule('node:module').syncBuiltinESMExports();
  });
  const star: SavedElement = { id: '00000000-0000-4000-8000-000000000001', name: 'Star', type: 'shape', kind: 'star', x: 0, y: 0, w: 10, h: 10, rotation: 0, opacity: 1, locked: false, hidden: false };
  await page.evaluate((element) => {
    void (window as unknown as Bridge).framequilt.saveElement(element);
  }, star);
  const folder = join(userData, 'elements');
  await expect.poll(() => readdir(folder).catch(() => [])).toEqual([expect.stringMatching(/^mine\.json\..+\.tmp$/)]);
  await app.close();
  expect(JSON.parse(await readFile(join(folder, 'mine.json'), 'utf8'))).toMatchObject({ elements: [{ name: 'Star' }] });
});

test('answers a bad payload with an error and keeps running', async () => {
  launched = await launch();
  const { page } = launched;
  // Calls through an untyped view of the bridge, as a page script with a bug would.
  const bad = await page.evaluate(() =>
    (window as unknown as { framequilt: { setSettings: (patch: unknown) => Promise<unknown> } }).framequilt.setSettings({
      appearance: 'purple',
      extra: 1,
    }),
  );
  expect(bad).toMatchObject({ ok: false, error: { code: 'invalid-payload', message: expect.any(String) } });
  const after = await page.evaluate(() => (window as unknown as Bridge).framequilt.getSettings());
  expect(after).toMatchObject({ ok: true, value: { appearance: 'system' } });
});
