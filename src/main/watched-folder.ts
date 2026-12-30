import { constants, watch, type Stats } from 'node:fs';
import { lstat, open, opendir, realpath, stat, type FileHandle } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { assetLimits, sniffFormat } from '../shared/image-bytes';
import { fileNameSchema, type FolderUpdate, type WatchedFile, type WatchedFolder } from '../shared/ipc';
import { isMissing } from './settings';
import { ajv } from './validation/layer-rules';

/** The bounds that keep a busy folder from filling the memory or holding up the app. */
export const watchLimits = {
  // shortcut: a folder with more entries ends the watch instead of being watched in part; raise it if users watch larger folders.
  entries: 5000,
  // shortcut: a tool that writes a thousand files gets them in over about a minute; raise it if that is too slow.
  filesPerLook: 20,
  /** Shortest time between two looks. A file counts as written once it is the same in two looks, so this is also how long it must rest. */
  gapMs: 1000,
  /** Wait after a hint, as one save gives several. */
  settleMs: 300,
  // shortcut: a change that gives no hint, such as a renamed parent folder, is noticed this late; shorten it if that is too slow.
  regularMs: 5000,
  // shortcut: a file nobody may read is tried this often, about once a gap, then only after it changes or on "Refresh now".
  tries: 30,
} as const;

// No format is told from bytes after these.
const headBytes = 64 * 1024;

/** What the watch takes from the system. `watch` gives hints only and returns a function that ends them. */
export type WatchSystem = {
  watch: (path: string, onHint: () => void, onError: () => void) => () => void;
  after: (ms: number, run: () => Promise<void>) => () => void;
  now: () => number;
};

const nodeSystem: WatchSystem = {
  watch: (path, onHint, onError) => {
    const watcher = watch(path, { persistent: false }, onHint);
    watcher.on('error', onError);
    return () => {
      watcher.close();
    };
  },
  after: (ms, run) => {
    const timer = setTimeout(() => void run(), ms).unref();
    return () => {
      clearTimeout(timer);
    };
  },
  now: () => performance.now(),
};

// Size and time of the last change; a file with another stamp than before is new or changed.
type Stamp = string;
const stampOf = ({ size, mtimeMs }: Stats): Stamp => `${String(size)} ${String(mtimeMs)}`;

type Watch = {
  status: WatchedFolder;
  path: string;
  identity: string;
  /** Files the page has, or never gets, as they were then. */
  done: Map<string, Stamp>;
  /** New and changed files, as the last look saw them. */
  seen: Map<string, Stamp>;
  /** Those of `seen` that two looks saw the same. */
  ready: Map<string, Stamp>;
  tries: Map<string, number>;
  lookedAt: number;
  due: number;
  cancel: () => void;
  unwatch: () => void;
  /** Refreshes that wait for the next look. */
  waiting: (() => void)[];
};

const isFileName = ajv.compile<string>(fileNameSchema);

// Tells a folder from another one that took its place under the same path. Linux gives the number of a removed folder to the next one made.
const identify = async (path: string): Promise<string> => {
  const folder = await stat(path);
  if (!folder.isDirectory()) throw new Error('Not a folder');
  return [folder.dev, folder.ino, process.platform === 'linux' ? folder.birthtimeMs : 0].join(' ');
};

// The regular files of the folder, never what a link points to. Null for more entries than the limit; a stamp is null when the file is there but cannot be asked.
const list = async (path: string): Promise<Map<string, Stamp | null> | null> => {
  const files = new Map<string, Stamp | null>();
  let entries = 0;
  for await (const { name } of await opendir(path)) {
    entries += 1;
    if (entries > watchLimits.entries) return null;
    if (!isFileName(name)) continue;
    try {
      const file = await lstat(join(path, name));
      if (file.isFile()) files.set(name, stampOf(file));
    } catch (error) {
      if (!isMissing(error)) files.set(name, null);
    }
  }
  return files;
};

const readBytes = async (handle: FileHandle, size: number): Promise<Uint8Array<ArrayBuffer>> => {
  const bytes = new Uint8Array(size);
  let at = 0;
  while (at < size) {
    const { bytesRead } = await handle.read(bytes, at, size - at, at);
    if (bytesRead === 0) break;
    at += bytesRead;
  }
  return bytes.slice(0, at);
};

// `later` when the file is locked, gone or no longer as the looks saw it; `other` when it is no picture.
const readPicture = async (path: string, name: string, stamp: Stamp): Promise<WatchedFile | 'later' | 'other'> => {
  let handle: FileHandle | undefined;
  try {
    // A link or a pipe can take the place of the file after the look. Windows has neither flag, and a missing one counts as 0.
    handle = await open(join(path, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const file = await handle.stat();
    if (!file.isFile() || stampOf(file) !== stamp) return 'later';
    if (sniffFormat(await readBytes(handle, Math.min(file.size, headBytes))) === null) return 'other';
    if (file.size > assetLimits.fileBytes) return { name, bytes: null };
    const bytes = await readBytes(handle, file.size);
    return bytes.length === file.size && stampOf(await handle.stat()) === stamp ? { name, bytes } : 'later';
  } catch {
    return 'later';
  } finally {
    await handle?.close();
  }
};

export type FolderWatch = {
  /** Watches this folder in place of the one before. The files in it now stay where they are. Null when a stop or another start came first. */
  start: (path: string) => Promise<WatchedFolder | null>;
  next: () => Promise<FolderUpdate>;
  refresh: () => Promise<{ nothingNew: boolean }>;
  stop: () => void;
};

/** Watches one folder, top level only. `onNews` says that `next` has a file or that the watch has ended. */
export const createFolderWatch = (onNews: () => void, system = nodeSystem): FolderWatch => {
  let current: Watch | null = null;
  let count = 0;
  let last: Promise<unknown> = Promise.resolve();
  // One at a time, so a look and a read never change the lists under each other.
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const result = last.then(run);
    last = result.catch(() => undefined);
    return result;
  };
  const isOn = (folder: Watch): boolean => current === folder && folder.status.state === 'watching';

  const answer = (folder: Watch): void => {
    for (const done of folder.waiting.splice(0)) done();
  };
  const release = (folder: Watch): void => {
    folder.cancel();
    folder.unwatch();
    answer(folder);
  };
  const end = (folder: Watch, state: 'gone' | 'too-many'): void => {
    release(folder);
    folder.status = { ...folder.status, state };
  };

  // Hints that come while a look is due do not put it off, or a tool that never pauses would never be looked at.
  const schedule = (folder: Watch, delayMs: number): void => {
    const now = system.now();
    const due = Math.max(now + delayMs, folder.lookedAt + watchLimits.gapMs);
    if (!isOn(folder) || folder.due <= due) return;
    folder.cancel();
    const cancel = system.after(due - now, () => look(folder));
    folder.due = due;
    folder.cancel = () => {
      cancel();
      folder.due = Infinity;
    };
  };

  const look = (folder: Watch): Promise<void> =>
    inTurn(async () => {
      if (!isOn(folder)) return;
      folder.cancel();
      // Asked for while another look ran.
      if (system.now() < folder.lookedAt + watchLimits.gapMs) {
        schedule(folder, 0);
        return;
      }
      const files = await identify(folder.path)
        .then((identity) => (identity === folder.identity ? list(folder.path) : Promise.reject(new Error('Another folder'))))
        .catch(() => 'gone' as const);
      if (!isOn(folder)) return;
      if (files === 'gone' || files === null) {
        end(folder, files ?? 'too-many');
        onNews();
        return;
      }
      folder.lookedAt = system.now();
      const { done, seen, ready, tries } = folder;
      for (const known of [done, seen, ready, tries]) for (const name of known.keys()) if (!files.has(name)) known.delete(name);
      for (const [name, stamp] of files) {
        if (stamp === null) continue;
        // It was there at the start but could not be asked then.
        if (done.get(name) === '') done.set(name, stamp);
        if (done.get(name) === stamp) seen.delete(name);
        else if (seen.get(name) !== stamp) {
          seen.set(name, stamp);
          ready.delete(name);
          tries.delete(name);
        } else if (ready.size < watchLimits.filesPerLook) ready.set(name, stamp);
      }
      if (ready.size > 0) onNews();
      // With a full list nothing more is taken until the page has emptied it.
      schedule(folder, seen.size > ready.size && ready.size < watchLimits.filesPerLook ? 0 : watchLimits.regularMs);
      answer(folder);
    });

  const takeNext = async (folder: Watch): Promise<WatchedFile | null> => {
    const { done, seen, ready, tries } = folder;
    for (const [name, stamp] of ready) {
      if ((await identify(folder.path).catch(() => null)) !== folder.identity) {
        end(folder, 'gone');
        return null;
      }
      const file = await readPicture(folder.path, name, stamp);
      if (!isOn(folder)) return null;
      ready.delete(name);
      const tried = (tries.get(name) ?? 0) + 1;
      if (file === 'later') {
        tries.set(name, tried);
        if (tried < watchLimits.tries) continue;
      } else tries.delete(name);
      seen.delete(name);
      done.set(name, stamp);
      if (typeof file !== 'string') return file;
    }
    if (seen.size > 0) schedule(folder, 0);
    return null;
  };

  const stop = (): void => {
    if (current && isOn(current)) release(current);
    current = null;
    // A disk that is gone can leave a call without an answer, which must not hold up the next folder.
    last = Promise.resolve();
  };

  return {
    start: (path) => {
      stop();
      count += 1;
      // Windows leaves no backslash in a name; elsewhere one is allowed, but reads like a path.
      const status: WatchedFolder = { id: count, name: basename(path).replaceAll('\\', '_'), state: 'watching' };
      const none = (): void => undefined;
      const folder: Watch = { status, path, identity: '', done: new Map(), seen: new Map(), ready: new Map(), tries: new Map(), lookedAt: 0, due: Infinity, cancel: none, unwatch: none, waiting: [] };
      current = folder;
      return inTurn(async () => {
        try {
          folder.path = await realpath(path);
          folder.identity = await identify(folder.path);
          if (!isOn(folder)) return null;
          // Before the first look, so nothing that changes after it goes unnoticed.
          folder.lookedAt = system.now();
          folder.unwatch = system.watch(
            folder.path,
            () => {
              schedule(folder, watchLimits.settleMs);
            },
            () => {
              if (!isOn(folder)) return;
              end(folder, 'gone');
              onNews();
            },
          );
          const files = await list(folder.path);
          if (files) for (const [name, stamp] of files) folder.done.set(name, stamp ?? '');
          else end(folder, 'too-many');
          // macOS starts to report a moment after `watch` returns, and never what changed before, so the first look by itself comes early.
          schedule(folder, watchLimits.gapMs);
        } catch {
          end(folder, 'gone');
        }
        return current === folder ? folder.status : null;
      });
    },
    next: () => {
      const asked = current;
      return inTurn(async () => {
        const file = asked && isOn(asked) ? await takeNext(asked) : null;
        // A folder chosen since then may still fail to open, and only the answer to its choice says how that ended.
        return asked && asked === current ? { folder: asked.status, file } : { folder: null, file: null };
      });
    },
    refresh: async () => {
      const folder = current;
      if (!folder || !isOn(folder)) return { nothingNew: false };
      for (const name of folder.tries.keys()) folder.done.delete(name);
      folder.tries.clear();
      const looked = new Promise<void>((resolve) => folder.waiting.push(resolve));
      schedule(folder, 0);
      await looked;
      return { nothingNew: isOn(folder) && folder.seen.size === 0 };
    },
    stop,
  };
};
