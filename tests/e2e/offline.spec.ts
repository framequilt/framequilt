import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { assetStore, close, editorStore, launch, type Launched } from './launch';

type OfflineRecord = { requests: string[]; connections: string[] };
type Violations = { securityViolations: string[] };

const recorder = join(import.meta.dirname, 'offline-recorder.js');
const offlineArgs = ['--host-resolver-rules=MAP * ~NOTFOUND'];
// Only the proof case sets this; the recorder then makes its own requests to an .invalid host.
const probeEnv = { FRAMEQUILT_OFFLINE_PROBE: '1' };

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  const closing = launched;
  launched = undefined;
  await close(closing);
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
  // Drawing a bundled object reads its picture from the app's own files.
  await (await editorStore(page)).evaluate((store) => {
    const placed = { id: crypto.randomUUID(), name: 'Trophy', x: 200, y: 200, w: 600, h: 600, rotation: 0, opacity: 1, locked: false, hidden: false };
    store.dispatch({ type: 'addLayer', layer: { ...placed, type: 'element', packId: 'dev.framequilt.objects', elementId: 'trophy' } });
  });
  await expect.poll(async () => (await assetStore(page)).evaluate(async (store) => (await store.element('dev.framequilt.objects', 'trophy'))?.width)).toBe(1024);
  expect(await page.evaluate(() => (window as unknown as Violations).securityViolations)).toEqual([]);
  expect(await offlineRecord(app)).toEqual({ requests: [], connections: [] });
  // An SVG is drawn in a session of its own, which the record covers too.
  const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#E8590C"/><image href="https://outside.invalid/a.png" width="20" height="20"/></svg>';
  const added = await (await assetStore(page)).evaluate(async (store, text) => {
    const result = await store.add(new TextEncoder().encode(text));
    return result.ok ? `${result.asset.ext} ${String(result.asset.width)}x${String(result.asset.height)}` : result.error;
  }, drawing);
  expect(added).toBe('png 1320x1320');
  expect(await offlineRecord(app)).toEqual({ requests: [], connections: [] });
});

test('records requests the main process makes before the app starts, in any session', async () => {
  launched = await launch(offlineArgs, undefined, { preload: recorder, env: probeEnv });
  const { app, page } = launched;
  await expect(page.getByRole('tablist')).toBeVisible();
  await expect
    .poll(async () => {
      const { requests, connections } = await offlineRecord(app);
      return { requests: requests.toSorted(), connections };
    })
    .toEqual({ requests: ['https://offline-probe.invalid/net-fetch', 'https://offline-probe.invalid/other-session'], connections: ['offline-probe.invalid:443'] });
});
