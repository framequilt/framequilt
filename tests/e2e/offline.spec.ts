import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launch, type Launched } from './launch';

type OfflineRecord = { requests: string[]; connections: string[] };
type Violations = { securityViolations: string[] };

const recorder = join(import.meta.dirname, 'offline-recorder.js');
const offlineArgs = ['--host-resolver-rules=MAP * ~NOTFOUND'];
// Only the proof case sets this; the recorder then makes its own requests to an .invalid host.
const probeEnv = { FRAMEQUILT_OFFLINE_PROBE: '1' };

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
});

const offlineRecord = (app: Launched['app']): Promise<OfflineRecord> =>
  app.evaluate(() => structuredClone((globalThis as unknown as { offlineRecord: OfflineRecord }).offlineRecord));

test('works with every host name failing to resolve and makes no network request', async () => {
  launched = await launch(offlineArgs, undefined, { preload: recorder });
  const { app, page } = launched;
  expect(await app.evaluate(({ app: electronApp }) => electronApp.commandLine.getSwitchValue('host-resolver-rules'))).toBe('MAP * ~NOTFOUND');
  // The content security policy stops a blocked fetch inside the page before the session hook sees it, so the page records those attempts.
  await page.addInitScript(() => {
    const violations: string[] = [];
    (window as unknown as Violations).securityViolations = violations;
    document.addEventListener('securitypolicyviolation', (event) => {
      violations.push(`${event.effectiveDirective} ${event.blockedURI}`);
    });
  });
  await page.reload();
  await expect(page.getByRole('tablist')).toBeVisible();
  expect(await offlineRecord(app)).toEqual({ requests: [], connections: [] });
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
  // Text makes the preview load the bundled fonts, which must come from the app's own files.
  await page.getByRole('tab', { name: 'Text' }).click();
  await page.getByRole('button', { name: 'Add text' }).click();
  await expect.poll(() => page.evaluate(() => [...document.fonts].some((face) => face.family === 'inter' && face.status === 'loaded'))).toBe(true);
  await expect.poll(() => page.locator('canvas.slide-canvas').first().getAttribute('data-renders')).toBe('2');
  expect(await page.evaluate(() => (window as unknown as Violations).securityViolations)).toEqual([]);
  expect(await offlineRecord(app)).toEqual({ requests: [], connections: [] });
});

test('records requests the main process makes before the app starts', async () => {
  launched = await launch(offlineArgs, undefined, { preload: recorder, env: probeEnv });
  const { app, page } = launched;
  await expect(page.getByRole('tablist')).toBeVisible();
  await expect
    .poll(() => offlineRecord(app))
    .toEqual({ requests: ['https://offline-probe.invalid/net-fetch'], connections: ['offline-probe.invalid:443'] });
});
