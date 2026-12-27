import { expect, test } from '@playwright/test';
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
