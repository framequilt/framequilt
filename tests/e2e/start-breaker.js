// Test-only main-process module, loaded with -r before the app's main script. START_FAULT names what goes wrong before the window is shown;
// an error box, which would wait for a click, is written to START_BOX instead. A start that hangs writes its process and profile there.
import { writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import process from 'node:process';
import { app, BrowserWindow, dialog, Menu } from 'electron';

const { START_FAULT: fault, START_BOX: box } = process.env;

// The app's 10 s timers that are still set.
const waiting = new Map();
const { setTimeout: start, clearTimeout: stop } = globalThis;
globalThis.setTimeout = Object.assign((run, ms, ...args) => {
  const timer = start(run, ms, ...args);
  if (ms === 10_000) waiting.set(timer, run);
  return timer;
}, start);
globalThis.clearTimeout = (timer) => {
  waiting.delete(timer);
  stop(timer);
};

let closeBox;
const boxClosed = new Promise((resolve) => {
  closeBox = resolve;
});
dialog.showErrorBox = (title, content) => {
  // The launch fails as soon as the page process ends; a late box shows on every system whether the app gets the time to end by itself.
  // It also outlasts the app's 500 ms wait before it saves the window state, so that save is due when the box closes.
  if (fault?.endsWith('page process ends')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);
  // A real box can stay open for long, so all that could still show a window behind it happens now.
  for (const run of waiting.values()) run();
  for (const window of BrowserWindow.getAllWindows()) window.emit('ready-to-show');
  const behind = BrowserWindow.getAllWindows().some((window) => window.isVisible());
  writeFileSync(box, `${title}\n${content}${behind ? '\nA window is open behind the box.' : ''}`);
  closeBox();
};

if (fault === 'reopened page process ends') {
  const { rename } = fs;
  let held = true;
  void boxClosed.then(() => {
    held = false;
  });
  // A save made before the box ends a little after it, so it reaches the disk only if the app waits for its saves.
  fs.rename = async (...args) => {
    if (held) {
      await boxClosed;
      await new Promise((resolve) => start(resolve, 300));
    }
    return rename(...args);
  };
  syncBuiltinESMExports();
}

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
let windows = 0;
app.on('browser-window-created', (_event, window) => {
  windows += 1;
  if (fault === 'page process ends' || (fault === 'reopened page process ends' && windows > 1)) {
    window.webContents.once('did-navigate', () => {
      // Some systems resize a new window by themselves, and the app then plans to save its state.
      window.emit('resize');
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
