import { randomUUID } from 'node:crypto';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { savedElementSchema, type ElementsRefusal, type SavedElement, type SavedElements } from '../shared/ipc';
import { writeFileAtomic } from './atomic-write';
import { isMissing } from './settings';
import { ajv } from './validation/layer-rules';

/** An element takes about half a kilobyte; the byte cap leaves room for long badge texts in many languages. */
export const savedElementLimits = { count: 100, bytes: 1024 * 1024 } as const;

const version = 1;

type ElementsFile = { version: typeof version; elements: unknown[] };

const isElementsFile = ajv.compile<ElementsFile>({
  type: 'object',
  additionalProperties: false,
  required: ['version', 'elements'],
  properties: { version: { const: version }, elements: { type: 'array' } },
});
const isSavedElement = ajv.compile<SavedElement>(savedElementSchema);

// Null when the file is there but cannot be read; it must then not be replaced, so the user can still repair it.
const read = async (file: string): Promise<unknown[] | null> => {
  try {
    if ((await stat(file)).size > savedElementLimits.bytes) throw new Error('The file is too large');
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (!isElementsFile(parsed)) throw new Error('Not a list of elements of a known version');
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
  };
};
