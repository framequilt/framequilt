// Test-only main-process module, loaded with -r before the app's main script. A test can hold the answers of one channel after the app made them, as if they were still on their way.
import { ipcMain } from 'electron';

const holds = new Map();
const handle = ipcMain.handle.bind(ipcMain);

ipcMain.handle = (channel, listener) => {
  handle(channel, async (...args) => {
    const answer = await listener(...args);
    const hold = holds.get(channel);
    if (hold) {
      hold.waiting += 1;
      await hold.over;
    }
    return answer;
  });
};

globalThis.answerHolder = {
  hold: (channel) => {
    const { promise, resolve } = Promise.withResolvers();
    holds.set(channel, { waiting: 0, over: promise, release: resolve });
  },
  waiting: (channel) => holds.get(channel)?.waiting ?? 0,
  release: (channel) => {
    holds.get(channel)?.release();
    holds.delete(channel);
  },
};
