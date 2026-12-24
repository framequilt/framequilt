import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow } from 'electron';

// Test-only entry: one hidden window on the harness page, with the app's web preferences.
void app.whenReady().then(() => {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true },
  });
  void window.loadURL(pathToFileURL(join(import.meta.dirname, 'dist/index.html')).href);
});

app.on('window-all-closed', () => {
  app.quit();
});
