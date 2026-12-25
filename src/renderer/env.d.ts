import type { FramequiltApi } from '../shared/ipc';

declare global {
  // Declaration merging onto Window needs an interface.
  interface Window {
    framequilt: FramequiltApi;
  }

  // Chromium's screen colour picker is not in the DOM typings; it is missing where the platform offers none.
  var EyeDropper: (new () => { open: (options?: { signal?: AbortSignal }) => Promise<{ sRGBHex: string }> }) | undefined;
}
