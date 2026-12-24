import { rm } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { launch, type Bridge, type Launched } from './launch';

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
});

test('has File, Edit, View, Export and Help menus', async () => {
  launched = await launch();
  const labels = await launched.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.map((item) => item.label));
  expect(labels?.slice(-5)).toEqual(['File', 'Edit', 'View', 'Export', 'Help']);
});

test('delivers an enabled menu action to the page until it unsubscribes', async () => {
  launched = await launch();
  const { app, page } = launched;
  const isEnabled = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('settings.open')?.enabled);
  const click = () =>
    app.evaluate(({ Menu }) => {
      Menu.getApplicationMenu()?.getMenuItemById('settings.open')?.click();
    });
  const received = () => page.evaluate(() => Reflect.get(window, 'receivedActions') as string[]);

  // The page enables settings.open itself on load, so start from a known disabled state.
  await expect.poll(isEnabled).toBe(true);
  await page.evaluate(() => (window as unknown as Bridge).framequilt.setMenuState({ enabled: [] }));
  expect(await isEnabled()).toBe(false);
  await page.evaluate(() => {
    const actions: string[] = [];
    Reflect.set(window, 'receivedActions', actions);
    Reflect.set(window, 'stopActions', (window as unknown as Bridge).framequilt.onMenuAction((id) => actions.push(id)));
  });
  const state = await page.evaluate(() => (window as unknown as Bridge).framequilt.setMenuState({ enabled: ['settings.open'] }));
  expect(state).toEqual({ ok: true, value: null });
  expect(await isEnabled()).toBe(true);

  await click();
  await expect.poll(received).toEqual(['settings.open']);

  await page.evaluate(() => {
    (Reflect.get(window, 'stopActions') as () => void)();
  });
  await click();
  // A delivered event would arrive within this wait; nothing must arrive after unsubscribing.
  await page.waitForTimeout(300);
  expect(await received()).toEqual(['settings.open']);
});
