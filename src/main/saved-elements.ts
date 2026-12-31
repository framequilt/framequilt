import { randomUUID } from 'node:crypto';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { savedElementSchema, type ElementsRefusal, type SavedElement, type SavedElements } from '../shared/ipc';
import { writeFileAtomic } from './atomic-write';
import { isMissing, settledWithin } from './settings';
import { ajv } from './validation/layer-rules';

/** An element takes about half a kilobyte; the byte cap leaves room for long badge texts in many languages. */
export const savedElementLimits = { count: 100, bytes: 1024 * 1024 } as const;

const version = 1;
// An element is four levels deep. Writing much deeper content back can overflow the stack.
const maxDepth = 64;

type ElementsFile = { version: typeof version; elements: unknown[] };

const isElementsFile = ajv.compile<ElementsFile>({
  type: 'object',
  additionalProperties: false,
  required: ['version', 'elements'],
  properties: { version: { const: version }, elements: { type: 'array' } },
});
// Compiled on first use, as these rules take 8 MB; ajv keeps the result.
const isSavedElement = (entry: unknown): entry is SavedElement => ajv.validate<SavedElement>(savedElementSchema, entry);

// Level by level, so the file cannot decide how deep the calls go.
const isTooDeep = (entries: readonly unknown[]): boolean => {
  let level: unknown[] = [...entries];
  for (let depth = 0; depth < maxDepth && level.length > 0; depth += 1) {
    level = level.flatMap((value) => (typeof value === 'object' && value !== null ? (Object.values(value) as unknown[]) : []));
  }
  return level.length > 0;
};

// Null when the file is there but cannot be read; it must then not be replaced, so the user can still repair it.
const read = async (file: string): Promise<unknown[] | null> => {
  try {
    if ((await stat(file)).size > savedElementLimits.bytes) throw new Error('The file is too large');
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (!isElementsFile(parsed)) throw new Error('Not a list of elements of a known version');
    if (isTooDeep(parsed.elements)) throw new Error('An entry is nested too deeply to be written back');
    return parsed.elements;
  } catch (error) {
    if (isMissing(error)) return [];
    console.error('The saved elements could not be read; the file is left as it is', error);
    return null;
  }
};

const readable = (entries: readonly unknown[]): SavedElement[] => {
  const ids = new Set<string>();
  return entries.filter((entry): entry is SavedElement => {
    if (ids.size >= savedElementLimits.count || !isSavedElement(entry) || ids.has(entry.id)) return false;
    ids.add(entry.id);
    return true;
  });
};

const listed = (entries: readonly unknown[]): SavedElements => {
  const elements = readable(entries);
  return { elements, skipped: entries.length - elements.length };
};

export type SavedElementStore = {
  list: () => Promise<SavedElements>;
  save: (element: SavedElement) => Promise<SavedElements | ElementsRefusal>;
  remove: (id: string) => Promise<SavedElements | ElementsRefusal>;
  /** Resolves once every save and removal asked for has settled, or after limitMs, whichever comes first. */
  flush: (limitMs: number) => Promise<void>;
};

/** Callers pass elements the IPC layer has already validated. Entries that break a rule are left out of the lists but stay in the file. */
export const createSavedElementStore = (file: string): SavedElementStore => {
  let last: Promise<unknown> = Promise.resolve();
  // One at a time, each on top of what the one before it wrote, so none is lost.
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const result = last.then(run);
    last = result.catch(() => undefined);
    return result;
  };
  // Entries that break a rule go back by value, not byte for byte: 1.0 becomes 1, and 1e400 becomes null.
  const write = async (entries: unknown[]): Promise<SavedElements | ElementsRefusal> => {
    const text = `${JSON.stringify({ version, elements: entries } satisfies ElementsFile)}\n`;
    if (Buffer.byteLength(text) > savedElementLimits.bytes) return { refused: 'too-large' };
    await mkdir(dirname(file), { recursive: true });
    await writeFileAtomic(file, text);
    return listed(entries);
  };
  return {
    list: () =>
      inTurn(async () => {
        const entries = await read(file);
        return entries ? listed(entries) : { unreadable: true };
      }),
    save: (element) =>
      inTurn(async () => {
        const entries = await read(file);
        if (!entries) return { unreadable: true };
        if (readable(entries).length >= savedElementLimits.count) return { refused: 'full' };
        return write([{ ...element, id: randomUUID() }, ...entries]);
      }),
    remove: (id) =>
      inTurn(async () => {
        const entries = await read(file);
        if (!entries) return { unreadable: true };
        const at = entries.findIndex((entry) => isSavedElement(entry) && entry.id === id);
        return at === -1 ? listed(entries) : write(entries.toSpliced(at, 1));
      }),
    flush: (limitMs) => settledWithin(last, limitMs),
  };
};
