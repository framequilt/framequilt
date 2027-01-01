import { mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { SavedElement, SettingsPatch } from '../../src/shared/ipc';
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

test('starts in English when the settings file names a language that Intl does not take', async () => {
  const userData = await realpath(await mkdtemp(join(tmpdir(), 'framequilt-e2e-')));
  await writeFile(join(userData, 'settings.json'), JSON.stringify({ language: 'abcd' }));
  launched = await launch([], userData);
  await expect(launched.page.getByRole('tab', { name: 'Themes' })).toBeVisible();
  await expect(launched.page.locator('html')).toHaveAttribute('lang', 'en');
});

test('starts in English when the page cannot read the settings', async () => {
  launched = await launch();
  const { app, page } = launched;
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('settings:get');
  });
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Themes' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

// Such a session saves nothing, so nothing is left to wait for when the app quits.
test('opens and quits when the settings file cannot be read', async () => {
  const userData = await realpath(await mkdtemp(join(tmpdir(), 'framequilt-e2e-')));
  await mkdir(join(userData, 'settings.json'));
  const unsaved = await launch([], userData);
  await expect(unsaved.page.getByRole('tab', { name: 'Themes' })).toBeVisible();
  await close(unsaved);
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

test('keeps the saved recent lists when a colour and a font are picked before the saved settings have reached the page', async () => {
  launched = await launch([], undefined, { preload: join(import.meta.dirname, 'answer-holder.js') });
  const { app, page } = launched;
  // Main saves in order, so this answer also holds every save the page sent before.
  const lists = (patch: SettingsPatch) =>
    page.evaluate(async (change) => {
      const result = await (window as unknown as Bridge).framequilt.setSettings(change);
      return result.ok ? { colours: result.value.recentColours, fonts: result.value.recentFonts } : result.error.code;
    }, patch);
  const before = { colours: ['#DA2F3A', '#2FDA6E'], fonts: ['syne', 'caveat'] };
  expect(await lists({ recentColours: before.colours, recentFonts: before.fonts })).toEqual(before);
  type HolderWindow = { answerHolder: Record<'hold' | 'release', (channel: string) => void> & { waiting: (channel: string) => number } };
  await app.evaluate(() => {
    (globalThis as unknown as HolderWindow).answerHolder.hold('settings:get');
  });
  await page.reload();
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as HolderWindow).answerHolder.waiting('settings:get'))).toBeGreaterThan(0);

  await page.getByRole('tab', { name: 'Text' }).click();
  await page.getByRole('button', { name: 'Add text' }).click();
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await inspector.getByRole('button', { name: /^Font: / }).click();
  await page.getByRole('dialog', { name: 'Font' }).getByRole('option', { name: 'Fraunces' }).click();
  await expect(inspector.getByRole('button', { name: 'Font: Fraunces' })).toBeVisible();
  await inspector.getByRole('button', { name: /^Text colour: / }).click();
  const colour = page.getByRole('dialog', { name: 'Text colour' });
  const recentColours = colour.getByRole('group', { name: 'Recent colours' }).getByRole('button');
  await colour.getByRole('group', { name: 'Swatches' }).getByRole('button').last().click();
  await page.keyboard.press('Escape');
  await expect(colour).toBeHidden();
  expect(await lists({})).toEqual(before);

  await app.evaluate(() => {
    (globalThis as unknown as HolderWindow).answerHolder.release('settings:get');
  });
  await inspector.getByRole('button', { name: /^Text colour: / }).click();
  await expect(recentColours).toHaveCount(2);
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
