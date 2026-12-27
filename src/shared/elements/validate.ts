import { imageSize, sniffFormat } from '../image-bytes';
import { packTextProblem } from '../pack-rules';

/** `file` is a path inside the pack folder. */
export type Element = { id: string; file: string; name: string; category: string; tags: string[] };
export type ElementPack = { id: string; name: string; version: string; license: string; author?: { name?: string; url?: string }; elements: Element[] };
export type ElementPackResult = { ok: true; value: ElementPack } | { ok: false; errors: string[] };

/** `side` is in pixels: an image at the limit decodes to 16 MB. */
export const elementLimits = { elements: 256, tags: 16, pathLength: 200, fileBytes: 4 * 1024 * 1024, packBytes: 64 * 1024 * 1024, side: 2048 } as const;

/** A refusal lists this many problems, then one line that more were left out. */
export const maxProblems = 50;
const capped = (problems: string[]): string[] => (problems.length > maxProblems ? [...problems.slice(0, maxProblems), 'more problems were left out'] : problems);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const unknownFields = (value: Record<string, unknown>, allowed: readonly string[], where: string, what: string): string[] =>
  Object.keys(value).filter((key) => !allowed.includes(key)).slice(0, maxProblems + 1).map((key) => `${where}${key}: not a field of ${what}`);

// Windows opens a device for these names, whatever extension follows.
const reservedName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/iu;

const imageName = /\.(png|webp)$/iu;

const pathProblem = (path: unknown): string | null => {
  if (path === undefined) return 'missing';
  if (typeof path !== 'string') return 'not text';
  if (path.length === 0 || path.length > elementLimits.pathLength) return `must be 1 to ${String(elementLimits.pathLength)} characters long`;
  if (path.includes('\\')) return 'holds a backslash';
  if (path.includes(':')) return 'holds a scheme or drive';
  if (path.startsWith('/')) return 'not a relative path';
  const segments = path.split('/');
  if (segments.includes('..')) return 'leaves the pack';
  if (segments.includes('')) return 'holds an empty segment';
  if (segments.some((segment) => segment.startsWith('.'))) return 'holds a hidden segment';
  if (path.includes('%')) return 'holds a percent sign';
  if (segments.some((segment) => /[. ]$/u.test(segment))) return 'holds a segment that ends in a dot or a space';
  if (segments.some((segment) => reservedName.test(segment))) return 'holds a name that Windows reserves';
  if (/[<>"|?*\p{C}]/u.test(path)) return 'holds a character that is not allowed';
  return imageName.test(path) ? null : 'not a PNG or WebP file name';
};

const authorProblems = (author: unknown): string[] => {
  if (author === undefined) return [];
  if (!isObject(author)) return ['author: not an object'];
  const problems = unknownFields(author, ['name', 'url'], 'author ', 'an author');
  const name = author['name'] === undefined ? null : packTextProblem('text', author['name']);
  if (name) problems.push(`author name: ${name}`);
  const { url } = author;
  if (url !== undefined && !(typeof url === 'string' && /^https:\/\/[^\s<>"\\\p{C}]{1,200}$/u.test(url))) problems.push('author url: not an https address');
  return problems;
};

const elementProblems = (element: unknown, where: string): string[] => {
  if (!isObject(element)) return [`${where}: not an object`];
  const problems = unknownFields(element, ['id', 'file', 'name', 'category', 'tags'], `${where} `, 'an element');
  const check = (field: string, problem: string | null): void => {
    if (problem) problems.push(`${where} ${field}: ${problem}`);
  };
  check('id', packTextProblem('id', element['id']));
  check('file', pathProblem(element['file']));
  for (const field of ['name', 'category']) if (element[field] !== undefined) check(field, packTextProblem('text', element[field]));
  const { tags } = element;
  if (tags === undefined) return problems;
  if (!Array.isArray(tags)) check('tags', 'not a list');
  else if (tags.length > elementLimits.tags) check('tags', `at most ${String(elementLimits.tags)} are allowed`);
  else tags.forEach((tag, index) => { check(`tags ${String(index + 1)}`, packTextProblem('text', tag ?? null)); });
  return problems;
};

const packProblems = (pack: Record<string, unknown>): string[] => {
  const problems = unknownFields(pack, ['id', 'name', 'version', 'license', 'author', 'elements'], '', 'a pack');
  for (const [field, rule] of [['id', 'packId'], ['name', 'text'], ['version', 'version'], ['license', 'license']] as const) {
    const problem = packTextProblem(rule, pack[field]);
    if (problem) problems.push(`${field}: ${problem}`);
  }
  problems.push(...authorProblems(pack['author']));
  const { elements } = pack;
  if (!Array.isArray(elements)) return [...problems, 'elements: not a list'];
  // Over the cap no element is read, so a hostile pack costs nothing more.
  if (elements.length === 0 || elements.length > elementLimits.elements) return [...problems, `elements: 1 to ${String(elementLimits.elements)} are allowed`];
  const ids = new Set<unknown>();
  elements.forEach((element: unknown, index) => {
    const where = `elements ${String(index + 1)}`;
    problems.push(...elementProblems(element, where));
    if (!isObject(element) || element['id'] === undefined) return;
    if (ids.has(element['id'])) problems.push(`${where} id: used twice`);
    ids.add(element['id']);
  });
  return problems;
};

type GivenPack = Omit<ElementPack, 'elements'> & { elements: (Pick<Element, 'id' | 'file'> & Partial<Element>)[] };

/**
 * Checks parsed JSON against the element pack format and fills in what it leaves out: an element's name is its id, its category
 * `other`. Written without a schema library, which compiles code at run time and so cannot run under the page's security policy.
 * The image files need `validateElementFiles` too.
 */
export const validateElementPack = (raw: unknown): ElementPackResult => {
  if (!isObject(raw)) return { ok: false, errors: ['the pack is not an object'] };
  const errors = packProblems(raw);
  if (errors.length > 0) return { ok: false, errors: capped(errors) };
  const pack = raw as GivenPack;
  return { ok: true, value: { ...pack, elements: pack.elements.map((element) => ({ ...element, name: element.name ?? element.id, category: element.category ?? 'other', tags: element.tags ?? [] })) } };
};

/** Why an image file of a pack is refused, or null. Reads the header only; decoding can still fail. */
export const elementFileProblem = (file: string, bytes: Uint8Array): string | null => {
  if (bytes.length > elementLimits.fileBytes) return `larger than ${String(elementLimits.fileBytes / 1024 / 1024)} MB`;
  const format = sniffFormat(bytes);
  if ((format !== 'png' && format !== 'webp') || format !== imageName.exec(file)?.[1]?.toLowerCase()) return 'not what its name says';
  const size = imageSize(bytes, format);
  if (!size || size.width === 0 || size.height === 0) return 'its size cannot be read';
  return Math.max(size.width, size.height) > elementLimits.side ? `more than ${String(elementLimits.side)} pixels on a side` : null;
};

/** Checks the files of a valid pack, keyed by their path in it; every file counts towards the total, named by the pack or not. */
export const validateElementFiles = (pack: ElementPack, files: ReadonlyMap<string, Uint8Array>): string[] => {
  let total = 0;
  for (const bytes of files.values()) total += bytes.length;
  if (total > elementLimits.packBytes) return [`the files are larger than ${String(elementLimits.packBytes / 1024 / 1024)} MB together`];
  return capped([...new Set(pack.elements.map(({ file }) => file))].flatMap((file) => {
    const bytes = files.get(file);
    const problem = bytes ? elementFileProblem(file, bytes) : 'missing';
    return problem ? [`${file}: ${problem}`] : [];
  }));
};
