import { copyFile, readFile } from 'node:fs/promises';
import { settingsSchema, type Settings, type SettingsPatch } from '../shared/ipc';
import { writeFileAtomic } from './atomic-write';
import { ajv } from './validation/layer-rules';

export const defaultSettings: Settings = { appearance: 'system', language: 'en' };

// The window waits for this read, and a disk that hangs never answers it. Long enough for a slow disk, as a late answer is not used.
const loadLimitMs = 10_000;

const isSettingsPatch = ajv.compile<SettingsPatch>(settingsSchema);

export const isMissing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';

/** Resolves once `work`, which must not reject, has settled, or after limitMs, whichever comes first. */
export const settledWithin = (work: Promise<unknown>, limitMs: number): Promise<void> => {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, limitMs);
  });
  return Promise.race([work.then(() => undefined), limit]).finally(() => {
    clearTimeout(timer);
  });
};

type Loaded = { settings: Settings; writable: boolean };

const parse = (text: string): SettingsPatch | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);
    return isSettingsPatch(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

// Returns writable: false when the file must not be replaced, so the user can still recover it by hand.
const load = async (file: string): Promise<Loaded> => {
  try {
    const parsed = parse(await readFile(file, 'utf8'));
    if (parsed) return { settings: { ...defaultSettings, ...parsed }, writable: true };
    await copyFile(file, `${file}.bak`);
    return { settings: defaultSettings, writable: true };
  } catch (error) {
    if (isMissing(error)) return { settings: defaultSettings, writable: true };
    console.error('Settings could not be loaded; using defaults for this session only', error);
    return { settings: defaultSettings, writable: false };
  }
};

export type SettingsStore = {
  get: () => Settings;
  set: (patch: SettingsPatch) => Promise<Settings>;
  /** Resolves once every pending write has settled, or after limitMs, whichever comes first. */
  flush: (limitMs: number) => Promise<void>;
};

// Callers pass a patch the IPC layer has already validated.
export const createSettingsStore = async (file: string): Promise<SettingsStore> => {
  const unread: Loaded = { settings: defaultSettings, writable: false };
  let loaded = unread;
  await settledWithin(
    load(file).then((answer) => {
      loaded = answer;
    }),
    loadLimitMs,
  );
  if (loaded === unread) console.error('Settings took too long to load; using defaults for this session only');
  // Taken once, so an answer that comes late cannot make the defaults replace the file.
  const { settings, writable } = loaded;
  let current = settings;
  let writes = Promise.resolve();
  return {
    get: () => current,
    set: (patch) => {
      // Updates run one at a time, each on top of the last saved state, so none is lost or reordered.
      const update = writes.then(async () => {
        const next = { ...current, ...patch };
        if (writable) await writeFileAtomic(file, `${JSON.stringify(next, null, 2)}\n`);
        current = next;
        return next;
      });
      writes = update.then(
        () => undefined,
        () => undefined,
      );
      return update;
    },
    flush: (limitMs) => settledWithin(writes, limitMs),
  };
};
