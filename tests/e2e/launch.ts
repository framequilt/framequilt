import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, type ElectronApplication, type JSHandle, type Page } from '@playwright/test';
import type { AssetStore } from '../../src/renderer/asset-store';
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
  const start = (): Promise<ElectronApplication> =>
    electron.launch({
      args: [...preload, root, `--user-data-dir=${dir}`, ...extraArgs],
      chromiumSandbox: true,
      ...(options.env === undefined ? {} : { env: { ...(process.env as Record<string, string>), ...options.env } }),
    });
  // Under load the virtual display on Linux refuses a connection now and then, and the app exits before it has a window.
  const refused = (error: unknown): boolean => process.platform === 'linux' && error instanceof Error && error.message.includes('Process failed to launch');
  const app = await start().catch((error: unknown) => {
    if (!refused(error)) throw error;
    return start().catch((again: unknown) => {
      if (!refused(again)) throw again;
      return start();
    });
  });
  const page = await app.firstWindow();
  // A test starts once the first view is drawn, so what it measures never includes the app's own first render.
  await page.locator('#root > *').first().waitFor();
  return { app, page, userData: dir };
};

type EditorProps = { store: EditorStore; assets: AssetStore<ImageBitmap> };

// Test-only: the stores are props of the provider above the app; this reads them through React's internal fiber.
const providerProp = async <K extends keyof EditorProps>(page: Page, name: K): Promise<JSHandle<EditorProps[K]>> => {
  await page.locator('#root > *').first().waitFor();
  const handle = await page.evaluateHandle((prop) => {
    const node = document.getElementById('root')?.firstElementChild as (Element & Record<string, unknown>) | null;
    const key = Object.keys(node ?? {}).find((candidate) => candidate.startsWith('__reactFiber$')) ?? '';
    type Fiber = { memoizedProps?: Partial<Record<string, unknown>>; return: Fiber | null };
    let fiber = (node?.[key] ?? null) as Fiber | null;
    while (fiber && fiber.memoizedProps?.[prop] === undefined) fiber = fiber.return;
    const value = fiber?.memoizedProps?.[prop];
    if (value === undefined) throw new Error(`no ${prop}`);
    return value;
  }, name);
  return handle as JSHandle<EditorProps[K]>;
};

export const editorStore = (page: Page): Promise<JSHandle<EditorStore>> => providerProp(page, 'store');

export const assetStore = (page: Page): Promise<JSHandle<AssetStore<ImageBitmap>>> => providerProp(page, 'assets');
