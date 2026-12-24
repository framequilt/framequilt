import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { WebContents, WebPreferences } from 'electron';

const root = join(import.meta.dirname, '../..');
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { version: string };

type Launched = { app: ElectronApplication; page: Page; userData: string };

const launch = async (extraArgs: string[] = []): Promise<Launched> => {
  // realpath because the macOS temp dir sits behind the /var -> /private/var symlink.
  const userData = await realpath(await mkdtemp(join(tmpdir(), 'framequilt-e2e-')));
  const app = await electron.launch({ args: [root, `--user-data-dir=${userData}`, ...extraArgs] });
  const page = await app.firstWindow();
  return { app, page, userData };
};

let launched: Launched | undefined;

test.afterEach(async () => {
  if (!launched) return;
  await launched.app.close();
  await rm(launched.userData, { recursive: true, force: true });
  launched = undefined;
});

test('opens a window with the product name and package version', async () => {
  launched = await launch();
  const { app, page, userData } = launched;
  await expect(page.getByRole('heading', { name: 'Framequilt' })).toBeVisible();
  await expect(page.getByTestId('app-version')).toHaveText(`Version ${version}`);
  expect(await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))).toBe(userData);
});

test('runs the page isolated and sandboxed without Node integration', async () => {
  launched = await launch();
  const prefs = await launched.app.evaluate(({ BrowserWindow }) => {
    // getLastWebPreferences is implemented but left out of Electron's public typings.
    const contents = BrowserWindow.getAllWindows()[0]?.webContents as
      | (WebContents & { getLastWebPreferences: () => WebPreferences | null })
      | undefined;
    const p = contents?.getLastWebPreferences();
    return { contextIsolation: p?.contextIsolation, sandbox: p?.sandbox, nodeIntegration: p?.nodeIntegration };
  });
  expect(prefs).toEqual({ contextIsolation: true, sandbox: true, nodeIntegration: false });
});

test('exposes neither require nor process to the page', async () => {
  launched = await launch();
  const globals = await launched.page.evaluate(() => [typeof Reflect.get(window, 'require'), typeof Reflect.get(window, 'process')]);
  expect(globals).toEqual(['undefined', 'undefined']);
});

test('blocks navigation to an external URL', async () => {
  launched = await launch();
  const { app, page } = launched;
  await expect(page.getByTestId('app-version')).toBeVisible();
  const appUrl = page.url();
  const requested: string[] = [];
  page.on('request', (request) => requested.push(request.url()));
  await page.evaluate(() => {
    window.location.href = 'https://example.com/';
  });
  // A blocked navigation never finishes, so locator auto-waiting would hang; read state directly instead.
  await page.waitForTimeout(500);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.getURL())).toBe(appUrl);
  expect(await page.evaluate(() => document.querySelector('h1')?.textContent)).toBe('Framequilt');
  expect(requested.filter((url) => url.startsWith('https://example.com'))).toEqual([]);
});

test('denies window.open', async () => {
  launched = await launch();
  const { app, page } = launched;
  const opened = await page.evaluate(() => window.open('https://example.com/') !== null);
  expect(opened).toBe(false);
  expect(app.windows()).toHaveLength(1);
});

test('starts and renders with DNS resolution disabled and no console errors', async () => {
  launched = await launch(['--host-resolver-rules=MAP * ~NOTFOUND']);
  const { page } = launched;
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  // Reload so listeners see the whole page lifecycle, not just what follows firstWindow().
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Framequilt' })).toBeVisible();
  await expect(page.getByTestId('app-version')).toHaveText(`Version ${version}`);
  expect(errors).toEqual([]);
});
