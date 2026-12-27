import { existsSync, statSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import { assetStore, editorStore } from '../e2e/launch';

const release = join(import.meta.dirname, '../../release');

// Unpacked app directories that electron-builder writes: pnpm dist on macOS gives mac-universal,
// pnpm pack:dir gives the host arch only. The newest build is the one under test.
const mac = 'Framequilt.app/Contents/MacOS/Framequilt';
const candidates: Partial<Record<NodeJS.Platform, string[]>> = {
  darwin: [`mac-universal/${mac}`, `mac-arm64/${mac}`, `mac/${mac}`],
  win32: process.arch === 'arm64' ? ['win-arm64-unpacked/Framequilt.exe'] : ['win-unpacked/Framequilt.exe'],
  linux: process.arch === 'arm64' ? ['linux-arm64-unpacked/framequilt'] : ['linux-unpacked/framequilt'],
};

const newestBuild = (paths: string[]): string | undefined =>
  paths
    .map((relative) => join(release, relative))
    .filter((path) => existsSync(path))
    .toSorted((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];

test('the packaged app opens a window with the product name and draws a bundled object', async () => {
  const paths = candidates[process.platform];
  if (paths === undefined) throw new Error(`No packaged build for ${process.platform}`);
  const executablePath = newestBuild(paths);
  if (executablePath === undefined) throw new Error(`No build in ${release}; run pnpm pack:dir or pnpm dist first`);

  const userData = await realpath(await mkdtemp(join(tmpdir(), 'framequilt-packaged-')));
  // Without chromiumSandbox, Playwright adds --no-sandbox on Linux.
  const app = await electron.launch({ executablePath, args: [`--user-data-dir=${userData}`], chromiumSandbox: true });
  try {
    const page = await app.firstWindow();
    await expect(page).toHaveTitle('Framequilt');
    await expect(page.getByRole('heading', { name: 'Framequilt' })).toBeVisible();
    expect(await app.evaluate(({ app: electronApp }) => electronApp.commandLine.hasSwitch('no-sandbox'))).toBe(false);
    // The object's picture is read from inside the packed archive.
    await (await editorStore(page)).evaluate((store) => {
      const placed = { id: crypto.randomUUID(), name: 'Trophy', x: 200, y: 200, w: 600, h: 600, rotation: 0, opacity: 1, locked: false, hidden: false };
      store.dispatch({ type: 'addLayer', layer: { ...placed, type: 'element', packId: 'dev.framequilt.objects', elementId: 'trophy' } });
    });
    await expect.poll(async () => (await assetStore(page)).evaluate(async (store) => (await store.element('dev.framequilt.objects', 'trophy'))?.width)).toBe(1024);
  } finally {
    await app.close();
    await rm(userData, { recursive: true, force: true });
  }
});
