import type { FramequiltApi } from '../shared/ipc';

declare global {
  // Declaration merging onto Window needs an interface.
  interface Window {
    framequilt: FramequiltApi;
  }
}
