// Test-only main-process module, loaded with -r before the app's main script. START_FAULT names what goes wrong before the window is shown;
// an error box, which would wait for a click, is written to START_BOX instead. A start that hangs writes its process and profile there.
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { app, dialog, Menu } from 'electron';

const { START_FAULT: fault, START_BOX: box } = process.env;

dialog.showErrorBox = (title, content) => {
  writeFileSync(box, `${title}\n${content}`);
};

if (fault === 'never gets ready' || fault === 'never starts') {
  writeFileSync(box, JSON.stringify({ pid: process.pid, profile: app.commandLine.getSwitchValue('user-data-dir') }));
  app.whenReady = () => new Promise(() => undefined);
}
if (fault === 'never starts') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);

if (fault === 'start throws') {
  Menu.setApplicationMenu = () => {
    throw new Error('no menu');
  };
}
app.on('browser-window-created', (_event, window) => {
  if (fault === 'page process ends') {
    window.webContents.once('did-navigate', () => {
      process.kill(window.webContents.getOSProcessId(), 'SIGKILL');
    });
  }
  if (fault === 'no first frame') {
    const emit = window.emit.bind(window);
    window.emit = (event, ...args) => {
      if (event !== 'ready-to-show') return emit(event, ...args);
      globalThis.firstFrameHeld = true;
      return false;
    };
  }
});
