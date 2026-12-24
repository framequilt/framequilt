import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import type { FramequiltApi } from '../../src/shared/ipc';

export const root = join(import.meta.dirname, '../..');

export type Launched = { app: ElectronApplication; page: Page; userData: string };

// The page sees the preload API as a global; tests cast to this inside page.evaluate.
export type Bridge = { framequilt: FramequiltApi };

// Pass userData to relaunch against the same profile.
export const launch = async (extraArgs: string[] = [], userData?: string): Promise<Launched> => {
  // realpath because the macOS temp dir sits behind the /var -> /private/var symlink.
  const dir = userData ?? (await realpath(await mkdtemp(join(tmpdir(), 'framequilt-e2e-'))));
  // Without chromiumSandbox, Playwright adds --no-sandbox on Linux.
  const app = await electron.launch({ args: [root, `--user-data-dir=${dir}`, ...extraArgs], chromiumSandbox: true });
  const page = await app.firstWindow();
  return { app, page, userData: dir };
};
