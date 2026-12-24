import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, session } from 'electron';

// Every request that is not for a local file is cancelled and recorded here; the offline spec reads it.
const blockedRequests = [];
globalThis.blockedRequests = blockedRequests;

// Test-only entry: one hidden window on the harness page, with the app's web preferences.
void app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    const local = details.url.startsWith('file:');
    if (!local) blockedRequests.push(details.url);
    callback({ cancel: !local });
  });
  const window = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true },
  });
  void window.loadURL(pathToFileURL(join(import.meta.dirname, 'dist/index.html')).href);
});

app.on('window-all-closed', () => {
  app.quit();
});
