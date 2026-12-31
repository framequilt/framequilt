// Test-only main-process module, loaded with -r before the app's main script. A test can hold the answers of one channel after the app made them, as if they were still on their way.
import { ipcMain } from 'electron';

// The answers held on each channel, oldest first.
const holds = new Map();
const handle = ipcMain.handle.bind(ipcMain);

ipcMain.handle = (channel, listener) => {
  handle(channel, async (...args) => {
    const answer = await listener(...args);
    const held = holds.get(channel);
    if (held) await new Promise((resolve) => held.push(resolve));
    return answer;
  });
};

globalThis.answerHolder = {
  hold: (channel) => {
    holds.set(channel, []);
  },
  waiting: (channel) => holds.get(channel)?.length ?? 0,
  // Lets the oldest held answer go and keeps holding the others.
  releaseFirst: (channel) => {
    holds.get(channel)?.shift()?.();
  },
  release: (channel) => {
    for (const go of holds.get(channel) ?? []) go();
    holds.delete(channel);
  },
};
