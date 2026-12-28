// Test-only main-process module, loaded with -r before the app's main script. It prints each quit step and each uncaught error, so a hang shows how far the app got and why.
import process from 'node:process';
import { inspect } from 'node:util';
import { app } from 'electron';

const print = (step) => {
  process.stdout.write(`[quit] ${step}\n`);
};

app.on('before-quit', () => {
  print('before-quit');
});
app.on('will-quit', (event) => {
  // Read after every listener has run, the app's own included; a held quit means the settings flush has started.
  process.nextTick(() => {
    print(event.defaultPrevented ? 'will-quit held' : 'will-quit');
  });
});
app.on('window-all-closed', () => {
  print('window-all-closed');
});
app.on('quit', (_event, exitCode) => {
  print(`quit ${String(exitCode)}`);
});
app.on('browser-window-created', (_event, window) => {
  const id = window.id;
  window.on('close', () => {
    print(`window close ${String(id)}`);
  });
  window.on('closed', () => {
    print(`window closed ${String(id)}`);
  });
  window.webContents.on('render-process-gone', (_gone, details) => {
    print(`renderer gone ${details.reason}`);
  });
});
app.on('child-process-gone', (_event, details) => {
  print(`child process gone ${details.type} ${details.reason}`);
});
process.on('exit', (code) => {
  print(`exit ${String(code)}`);
});
// Electron shows an uncaught error in a modal box and logs nothing; this event only observes, and comes before the box can block.
process.on('uncaughtExceptionMonitor', (error) => {
  print(`uncaught ${inspect(error)}`);
});
