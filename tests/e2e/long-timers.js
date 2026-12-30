// Test-only main-process module, loaded with -r before the app's main script. Timers over a minute wait in `longTimers` until a test runs them, so no test sits them out.
const start = globalThis.setTimeout;

globalThis.longTimers = [];
globalThis.setTimeout = Object.assign((run, ms, ...args) => {
  if (!(ms > 60_000)) return start(run, ms, ...args);
  globalThis.longTimers.push({ run, ms });
  return start(() => undefined, 0);
}, start);
