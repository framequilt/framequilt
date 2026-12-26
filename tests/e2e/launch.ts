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

/**
 * `preload` is a main-process module loaded before the app's main script; `env` is added to the inherited environment.
 * `systemClipboard` leaves the clipboard keys and the Edit menu on the real system clipboard instead of the stand-in below.
 */
export type LaunchOptions = { preload?: string; env?: Record<string, string>; systemClipboard?: boolean };

type ClipboardCommand = 'copy' | 'cut' | 'paste';

// Runs in the page, so it must not use anything from this module. Text copied in a field is kept here; the paste key and
// the Edit menu's Paste send the focused element a paste event that carries only that text, and no picture.
const clipboardStandIn = (): void => {
  const page = window as unknown as { testClipboard?: Record<ClipboardCommand, () => void> };
  if (page.testClipboard) return;
  const textTypes = new Set(['', 'text', 'search', 'url', 'tel', 'email', 'password', 'number']);
  const field = (): HTMLElement | null => {
    const node = document.activeElement;
    if (node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement && textTypes.has(node.type))) return node;
    return node instanceof HTMLElement && node.isContentEditable ? node : null;
  };
  const selected = (node: HTMLElement): string =>
    node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement
      ? node.value.slice(node.selectionStart ?? 0, node.selectionEnd ?? 0)
      : (document.getSelection()?.toString() ?? '');
  let text = '';
  const copy = (): void => {
    const node = field();
    if (node) text = selected(node);
  };
  const cut = (): void => {
    const node = field();
    if (!node) return;
    text = selected(node);
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    document.execCommand('delete');
  };
  const paste = (): void => {
    const data = new DataTransfer();
    if (text) data.setData('text/plain', text);
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data });
    const untouched = (document.activeElement ?? document.body).dispatchEvent(event);
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    if (untouched && text && field()) document.execCommand('insertText', false, text);
  };
  page.testClipboard = { copy, cut, paste };
  const mac = navigator.userAgent.includes('Macintosh');
  // Capture phase, ahead of the app's own key handler; a key marked handled never reaches the native clipboard commands.
  window.addEventListener(
    'keydown',
    (event) => {
      if (!(mac ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      const command = key === 'v' ? paste : !field() ? undefined : key === 'c' ? copy : key === 'x' ? cut : undefined;
      if (!command) return;
      event.preventDefault();
      command();
    },
    true,
  );
};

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
  // The canvas takes its size in a frame, and a loaded virtual display can hold the first frames back for seconds.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  if (options.systemClipboard !== true) {
    await page.addInitScript(clipboardStandIn);
    await page.evaluate(clipboardStandIn);
    await app.evaluate(({ BrowserWindow }) => {
      for (const { webContents } of BrowserWindow.getAllWindows()) {
        for (const command of ['copy', 'cut', 'paste'] as const) {
          webContents[command] = () => {
            void webContents.executeJavaScript(`window.testClipboard?.${command}()`);
          };
        }
      }
    });
  }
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
