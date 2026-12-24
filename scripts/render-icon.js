// Rasterises build/icon.svg to build/icon.png. Run with `pnpm icon`.
import console from 'node:console';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';

const size = 1024;
const buildDir = join(import.meta.dirname, '../build');

app.commandLine.appendSwitch('force-device-scale-factor', '1');

void app.whenReady().then(async () => {
  const svg = await readFile(join(buildDir, 'icon.svg'), 'utf8');
  const win = new BrowserWindow({ width: size, height: size, show: false, transparent: true, webPreferences: { offscreen: true } });
  // capturePage fails on offscreen windows; the paint event delivers the full frame instead.
  const painted = new Promise((resolve) => win.webContents.once('paint', (_event, _dirty, image) => resolve(image)));
  await win.loadURL(`data:image/svg+xml,${encodeURIComponent(svg)}`);
  const image = await painted;
  await writeFile(join(buildDir, 'icon.png'), image.toPNG());
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
