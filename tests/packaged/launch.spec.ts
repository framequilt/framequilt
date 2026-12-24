import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const release = join(import.meta.dirname, '../../release');

// Unpacked app directories that electron-builder writes for the targets in electron-builder.yml.
const executables: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'mac-universal/Framequilt.app/Contents/MacOS/Framequilt',
  win32: process.arch === 'arm64' ? 'win-arm64-unpacked/Framequilt.exe' : 'win-unpacked/Framequilt.exe',
  linux: 'linux-unpacked/framequilt',
};

test('the packaged app opens a window with the product name', async () => {
  const relative = executables[process.platform];
  if (relative === undefined) throw new Error(`No packaged build for ${process.platform}`);
  const executablePath = join(release, relative);
  expect(existsSync(executablePath), `${executablePath} exists; run pnpm dist first`).toBe(true);

  const userData = await realpath(await mkdtemp(join(tmpdir(), 'framequilt-packaged-')));
  const app = await electron.launch({ executablePath, args: [`--user-data-dir=${userData}`] });
  try {
    const page = await app.firstWindow();
    await expect(page).toHaveTitle('Framequilt');
    await expect(page.getByRole('heading', { name: 'Framequilt' })).toBeVisible();
  } finally {
    await app.close();
    await rm(userData, { recursive: true, force: true });
  }
});
