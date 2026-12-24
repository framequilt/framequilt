import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, type ElectronApplication, type JSHandle, type Page } from '@playwright/test';
import type { EditorStore } from '../../src/renderer/state/store';
import type { FramequiltApi } from '../../src/shared/ipc';

export const root = join(import.meta.dirname, '../..');

export type Launched = { app: ElectronApplication; page: Page; userData: string };

// The page sees the preload API as a global; tests cast to this inside page.evaluate.
export type Bridge = { framequilt: FramequiltApi };

/** `preload` is a main-process module loaded before the app's main script; `env` is added to the inherited environment. */
export type LaunchOptions = { preload?: string; env?: Record<string, string> };

// Pass userData to relaunch against the same profile.
export const launch = async (extraArgs: string[] = [], userData?: string, options: LaunchOptions = {}): Promise<Launched> => {
  // realpath because the macOS temp dir sits behind the /var -> /private/var symlink.
  const dir = userData ?? (await realpath(await mkdtemp(join(tmpdir(), 'framequilt-e2e-'))));
  // Electron reads -r before the app path, like Node's --require.
  const preload = options.preload === undefined ? [] : ['-r', options.preload];
  // Without chromiumSandbox, Playwright adds --no-sandbox on Linux.
  const app = await electron.launch({
    args: [...preload, root, `--user-data-dir=${dir}`, ...extraArgs],
    chromiumSandbox: true,
    ...(options.env === undefined ? {} : { env: { ...(process.env as Record<string, string>), ...options.env } }),
  });
  const page = await app.firstWindow();
  return { app, page, userData: dir };
};

/** Test-only: the editor store is the value React holds for the provider above the app; this reads it through React's internal fiber. */
export const editorStore = async (page: Page): Promise<JSHandle<EditorStore>> => {
  await page.locator('#root > *').first().waitFor();
  return page.evaluateHandle(() => {
    const node = document.getElementById('root')?.firstElementChild as (Element & Record<string, unknown>) | null;
    const key = Object.keys(node ?? {}).find((name) => name.startsWith('__reactFiber$')) ?? '';
    type Fiber = { memoizedProps?: { store?: EditorStore }; return: Fiber | null };
    let fiber = (node?.[key] ?? null) as Fiber | null;
    while (fiber && !fiber.memoizedProps?.store) fiber = fiber.return;
    const store = fiber?.memoizedProps?.store;
    if (!store) throw new Error('no store');
    return store;
  });
};
