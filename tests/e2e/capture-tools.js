// Test-only main-process module, loaded with -r before the app's main script. It answers for the capture tools, so no test starts a real one; every other program runs as usual.
import { Buffer } from 'node:buffer';
import childProcess from 'node:child_process';
import { ipcMain } from 'electron';
import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';
import { setImmediate } from 'node:timers';

const { execFile } = childProcess;
const isTool = (path) => path === '/usr/bin/xcrun' || /[\\/]adb(?:\.exe)?$/.test(path);

globalThis.captureTools = {
  calls: [],
  /** How often the page asked for a capture. */
  requests: 0,
  /** What the next runs give, in order: a base64 `output`, or an exit `code` with its `errors`. */
  answers: [],
  /** Runs with no answer yet. */
  waiting: [],
};

// As the real tool does, the screenshot command of the Simulator writes a file and prints no picture.
const answer = ({ args, cwd, done }, { output = '', code = 0, errors = '' }) => {
  if (args.includes('screenshot') && code === 0) {
    writeFileSync(resolve(cwd ?? '.', args.at(-1)), Buffer.from(output, 'base64'));
    output = '';
  }
  done(code === 0 ? null : Object.assign(new Error('Command failed'), { code }), Buffer.from(output, 'base64'), Buffer.from(errors));
};

globalThis.captureTools.release = (next) => {
  answer(globalThis.captureTools.waiting.shift(), next);
};

childProcess.execFile = (path, args, options, done) => {
  if (!isTool(path)) return execFile(path, args, options, done);
  const { calls, answers, waiting } = globalThis.captureTools;
  calls.push({ path, args, shell: options.shell ?? false, env: Object.keys(options.env) });
  const next = answers.shift();
  const run = { args, cwd: options.cwd, done };
  if (next) setImmediate(answer, run, next);
  else waiting.push(run);
  return { kill: () => true };
};
syncBuiltinESMExports();

const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => {
  handle(channel, (...args) => {
    if (channel === 'capture:take') globalThis.captureTools.requests += 1;
    return listener(...args);
  });
};
