import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, screen, session, type IpcMainInvokeEvent } from 'electron';
import { folderNewsChannel, menuActionChannel, type IpcContract } from '../shared/ipc';
import { menuActions, pageShortcut, type MenuActionId } from '../shared/menu';
import { capture } from './capture';
import { decodeHeic, removeStaleFoldersTwice } from './heic';
import { setLanguage, shownLanguage, t } from './i18n';
import { registerHandler } from './ipc';
import { buildMenuTemplate } from './menu';
import { isAllowedNavigation } from './navigation';
import { createSavedElementStore } from './saved-elements';
import { createSettingsStore, type SettingsStore } from './settings';
import { rasteriseSvg } from './svg-raster';
import { createFolderWatch } from './watched-folder';
import { fitWindowBounds, minWindowSize } from './window-bounds';

const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];
const rendererFile = join(import.meta.dirname, '../renderer/index.html');
const appUrl = devServerUrl ?? pathToFileURL(rendererFile).href;
const saveWindowDelayMs = 500;
// A hung disk must not stop the app from quitting.
const quitFlushLimitMs = 2000;
// A window that waits for its first frame is hidden, and a page that never draws one must not leave the app running unseen.
const showLimitMs = 10_000;

let mainWindow: BrowserWindow | null = null;
// Whether a text field in the page has focus, as the page last reported; the clipboard keys then belong to that field.
let textFocus = false;
// What the page last asked of the menu, for a menu built again in another language.
let menuState: IpcContract['menu:setState']['request'] = { enabled: [] };
const textClipboard = { 'edit.cut': 'cut', 'edit.copy': 'copy', 'edit.paste': 'paste' } as const;

const isTrustedSender = (event: IpcMainInvokeEvent): boolean =>
  event.senderFrame !== null && isAllowedNavigation(event.senderFrame.url, appUrl);

// Without a window only this box tells the user, and a process left running would hold the instance lock against the next start.
const giveUp = (error: unknown): void => {
  console.error('The app could not start', error);
  dialog.showErrorBox(t('error.start.title'), t('error.start.body'));
  app.exit(1);
};

// The session may hold saves that are not on disk yet, so this ends the app by the normal quit, which waits for them.
const giveUpReopening = (error: unknown): void => {
  console.error('The window could not be opened again', error);
  dialog.showErrorBox(t('error.reopen.title'), t('error.start.body'));
  app.quit();
};

const createWindow = (store: SettingsStore, onFailure: (error: unknown) => void): void => {
  const saved = store.get().window;
  const bounds = fitWindowBounds(
    saved,
    screen.getAllDisplays().map((display) => display.workArea),
    screen.getPrimaryDisplay().workArea,
  );
  const window = new BrowserWindow({
    ...bounds,
    minWidth: minWindowSize.width,
    minHeight: minWindowSize.height,
    show: false,
    title: 'Framequilt',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  mainWindow = window;
  if (saved?.maximized) window.maximize();
  // The page handles these keys itself (text fields included), so the menu must not act on the same press as well.
  window.webContents.on('before-input-event', (_event, input) => {
    window.webContents.setIgnoreMenuShortcuts(input.type === 'keyDown' && pageShortcut(input, process.platform === 'darwin', textFocus) !== null);
  });

  let saveTimer: NodeJS.Timeout | undefined;
  const saveWindowState = (): void => {
    clearTimeout(saveTimer);
    const state = { ...window.getNormalBounds(), maximized: window.isMaximized() };
    store.set({ window: state }).catch((error: unknown) => {
      console.error('Saving the window state failed', error);
    });
  };
  const scheduleSave = (): void => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveWindowState, saveWindowDelayMs);
  };
  window.on('move', scheduleSave);
  window.on('resize', scheduleSave);
  window.on('close', saveWindowState);

  let shown = false;
  const show = (): void => {
    clearTimeout(showTimer);
    shown = true;
    window.show();
  };
  const showTimer = setTimeout(show, showLimitMs);
  window.once('ready-to-show', show);
  window.webContents.once('render-process-gone', (_event, { reason }) => {
    if (shown) return;
    // The error box can stay open for long, and no empty window may appear behind it.
    clearTimeout(showTimer);
    window.off('ready-to-show', show);
    onFailure(new Error(`The page process ended before the window was shown: ${reason}`));
  });
  window.on('closed', () => {
    clearTimeout(showTimer);
    // `app.exit` destroys a window without `close`, which would leave a planned save to run on it.
    clearTimeout(saveTimer);
    mainWindow = null;
  });
  void window.loadURL(appUrl);
};

const installMenu = (): void => {
  const menu = Menu.buildFromTemplate(
    buildMenuTemplate({
      isMac: process.platform === 'darwin',
      isWindows: process.platform === 'win32',
      isDev: !app.isPackaged,
      appName: app.name,
      onAction: (id) => {
        // Accelerators only fire while the app is focused; the fallback covers a click with no focused window.
        const contents = (BrowserWindow.getFocusedWindow() ?? mainWindow)?.webContents;
        const command = id in textClipboard ? textClipboard[id as keyof typeof textClipboard] : undefined;
        // Paste is native even outside a text field: the page's paste event carries a copied picture, and the page falls back to its layers.
        if (command && (textFocus || id === 'edit.paste')) contents?.[command]();
        else contents?.send(menuActionChannel, id);
      },
    }),
  );
  Menu.setApplicationMenu(menu);
};

const applyMenuState = (): void => {
  const named: Partial<Record<MenuActionId, string>> = menuState.labels ?? {};
  const menu = Menu.getApplicationMenu();
  for (const action of menuActions) {
    const item = menu?.getMenuItemById(action.id);
    if (!item) continue;
    item.enabled = menuState.enabled.includes(action.id);
    item.label = named[action.id] ?? t(action.labelKey);
  }
};

const start = async (): Promise<void> => {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);

  const store = await createSettingsStore(join(app.getPath('userData'), 'settings.json'));
  nativeTheme.themeSource = store.get().appearance;
  await setLanguage(store.get().language);
  installMenu();
  const savedElements = createSavedElementStore(join(app.getPath('userData'), 'elements', 'mine.json'));

  let flushed = false;
  app.on('will-quit', (event) => {
    if (flushed) return;
    event.preventDefault();
    void Promise.all([store.flush(quitFlushLimitMs), savedElements.flush(quitFlushLimitMs)]).then(() => {
      flushed = true;
      // Electron ignores a quit asked for while it still emits this event, which is when this runs if nothing was left to write.
      setImmediate(() => {
        app.quit();
      });
    });
  });

  registerHandler(ipcMain, isTrustedSender, 'app:version', () => app.getVersion());
  registerHandler(ipcMain, isTrustedSender, 'settings:get', () => store.get());
  registerHandler(ipcMain, isTrustedSender, 'settings:set', async (patch) => {
    const next = await store.set(patch);
    nativeTheme.themeSource = next.appearance;
    // Not the language before this save: two saves can overlap, and the menu must end in the last one.
    if (next.language !== shownLanguage()) {
      await setLanguage(next.language);
      installMenu();
      applyMenuState();
    }
    return next;
  });
  registerHandler(ipcMain, isTrustedSender, 'menu:setState', (state) => {
    textFocus = state.textFocus ?? false;
    menuState = state;
    applyMenuState();
    return null;
  });
  registerHandler(ipcMain, isTrustedSender, 'svg:rasterise', rasteriseSvg);
  registerHandler(ipcMain, isTrustedSender, 'heic:decode', (bytes) => decodeHeic(bytes));
  registerHandler(ipcMain, isTrustedSender, 'elements:list', savedElements.list);
  registerHandler(ipcMain, isTrustedSender, 'elements:save', savedElements.save);
  registerHandler(ipcMain, isTrustedSender, 'elements:remove', ({ id }) => savedElements.remove(id));

  const folderWatch = createFolderWatch(() => mainWindow?.webContents.send(folderNewsChannel));
  app.on('will-quit', folderWatch.stop);
  let choosing = false;
  registerHandler(ipcMain, isTrustedSender, 'folder:choose', async () => {
    if (choosing || !mainWindow) return null;
    choosing = true;
    let path: string | undefined;
    try {
      const { filePaths } = await dialog.showOpenDialog(mainWindow, { title: t('section.uploads.folder.watch'), buttonLabel: t('section.uploads.folder.confirm'), properties: ['openDirectory'] });
      path = filePaths[0];
    } finally {
      choosing = false;
    }
    return path === undefined ? null : folderWatch.start(path);
  });
  registerHandler(ipcMain, isTrustedSender, 'folder:next', folderWatch.next);
  registerHandler(ipcMain, isTrustedSender, 'folder:refresh', folderWatch.refresh);
  registerHandler(ipcMain, isTrustedSender, 'folder:stop', () => {
    folderWatch.stop();
    return null;
  });

  registerHandler(ipcMain, isTrustedSender, 'capture:take', (source) => capture(source));

  createWindow(store, giveUp);
  removeStaleFoldersTwice();
  // Not a count of windows: a hidden window drawing an SVG may be open while the editor is closed.
  const reopen = (): void => {
    if (!mainWindow) createWindow(store, giveUpReopening);
  };
  app.on('activate', reopen);
  // The other instance has ended by itself, so without a window here the user would see none at all.
  app.on('second-instance', reopen);
};

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (event) => {
      if (!isAllowedNavigation(event.url, appUrl)) event.preventDefault();
    });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  void app.whenReady().then(start).catch(giveUp);
}
