// Test-only main-process module, loaded with -r before the app's main script. It prints each quit step, so a close that hangs shows how far it got.
import process from 'node:process';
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
