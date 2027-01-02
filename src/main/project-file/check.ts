import { webcrypto } from 'node:crypto';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020';
import { sniffFont } from '../../shared/font-bytes';
import { fitsPixelCap, imageSize, sniffFormat } from '../../shared/image-bytes';
import { checkIntegrity } from '../../shared/model/integrity';
import { migrateProject } from '../../shared/model/migrations';
import schema from '../../shared/model/project.schema.json';
import type { Asset, Project } from '../../shared/model/types';
import { containerVersion, entryNames, metaSchema, Refusal, viewSchema, type AssetProblem, type ProjectFileLimits, type ProjectFileRules, type ProjectMeta, type ViewState, versionsSchema } from './format';

// Takes out the fields that a later version added, instead of refusing them.
const ajv = new Ajv2020({ discriminator: true, strict: true, removeAdditional: true }).addSchema(schema);
const hasVersions = ajv.compile<Pick<ProjectMeta, 'containerVersion' | 'schemaVersion'>>(versionsSchema);
const isAppVersion = ajv.compile<string>(metaSchema.properties.appVersion);
const isMeta = ajv.compile<ProjectMeta>(metaSchema);
const isView = ajv.compile<ViewState>(viewSchema);

const parseJson = (bytes: Uint8Array, entry: string): unknown => {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Refusal({ code: 'invalid-json', entry });
  }
};

const versionIn = (raw: unknown, key: 'containerVersion' | 'schemaVersion'): number => {
  const version: unknown = typeof raw === 'object' && raw !== null && key in raw ? (raw as Record<string, unknown>)[key] : undefined;
  return typeof version === 'number' && Number.isInteger(version) ? version : 0;
};

const metaAs = <T>(raw: unknown, is: ValidateFunction<T>): T => {
  if (!is(raw)) throw new Refusal({ code: 'invalid-meta', path: is.errors?.[0]?.instancePath ?? '' });
  return raw;
};

const parseVersions = (bytes: Uint8Array, { steps }: ProjectFileRules): Pick<ProjectMeta, 'containerVersion' | 'schemaVersion'> => {
  const raw = parseJson(bytes, entryNames.meta);
  // The versions come first: a newer app may have changed every other field.
  const fileContainer = versionIn(raw, 'containerVersion');
  if (fileContainer > containerVersion) throw new Refusal({ code: 'newer-container', fileVersion: fileContainer, appVersion: containerVersion });
  const fileSchema = versionIn(raw, 'schemaVersion');
  const appSchema = steps.length + 1;
  if (fileSchema > appSchema) throw new Refusal({ code: 'newer-schema', fileVersion: fileSchema, appVersion: appSchema });
  return metaAs(raw, hasVersions);
};

export const parseMeta = (bytes: Uint8Array, rules: ProjectFileRules): ProjectMeta => metaAs(parseVersions(bytes, rules), isMeta);

/** What only `meta.json` knows; the rest of it can be wrong without harm. `appVersion` is null when it is not valid. */
export const parseOrigin = (bytes: Uint8Array, rules: ProjectFileRules): { containerVersion: number; appVersion: string | null } => {
  const raw: { containerVersion: number; appVersion?: unknown } = parseVersions(bytes, rules);
  return { containerVersion: raw.containerVersion, appVersion: isAppVersion(raw.appVersion) ? raw.appVersion : null };
};

/** What `meta.json` repeats of the project. */
export const projectFacts = ({ schemaVersion, createdAt, updatedAt, name, slides }: Project): Omit<ProjectMeta, 'containerVersion' | 'appVersion'> => ({
  schemaVersion,
  createdAt,
  updatedAt,
  name,
  slideCount: slides.length,
});

export const parseView = (bytes: Uint8Array): ViewState | null => {
  const raw = parseJson(bytes, entryNames.view);
  return isView(raw) ? raw : null;
};

// A small file can stand for JSON whose objects take gigabytes or nest past the stack, so its shape is measured before it is parsed.
// It may be no JSON at all, so the work must stay one look at each byte whatever follows what.
const checkShape = (json: Uint8Array<ArrayBuffer>, limits: ProjectFileLimits): void => {
  const text = Buffer.from(json.buffer, json.byteOffset, json.length);
  const refuse = (limit: keyof ProjectFileLimits): never => {
    throw new Refusal({ code: 'limit', limit });
  };
  const keys = new Set<string>();
  let values = 0;
  let objects = 0;
  let depth = 0;
  // Commas so far in the array or object open at each depth, and the limit it is held to.
  const commas = [0];
  const limitAt: ('projectItems' | 'projectMembers')[] = ['projectItems'];
  // The last string that no colon has taken as a field name yet.
  let string: { start: number; end: number } | null = null;
  for (let at = 0; at < json.length; at += 1) {
    switch (json[at]) {
      case 0x22: {
        const start = at + 1;
        for (at = start; at < json.length && json[at] !== 0x22; at += 1) if (json[at] === 0x5c) at += 1;
        string = { start, end: at };
        break;
      }
      case 0x3a:
        if (!string) throw new Refusal({ code: 'invalid-json', entry: entryNames.project });
        if (string.end - string.start > limits.projectKeyBytes) refuse('projectKeyBytes');
        keys.add(text.toString('latin1', string.start, string.end));
        string = null;
        if (keys.size > limits.projectKeys) refuse('projectKeys');
        break;
      case 0x2c: {
        values += 1;
        const count = (commas[depth] ?? 0) + 1;
        commas[depth] = count;
        const limit = limitAt[depth] ?? 'projectItems';
        if (count >= limits[limit]) refuse(limit);
        break;
      }
      case 0x7b:
      case 0x5b:
        values += 1;
        objects += 1;
        if (objects > limits.projectObjects) refuse('projectObjects');
        depth += 1;
        commas[depth] = 0;
        limitAt[depth] = json[at] === 0x7b ? 'projectMembers' : 'projectItems';
        if (depth > limits.projectDepth) refuse('projectDepth');
        break;
      case 0x7d:
      case 0x5d:
        depth = Math.max(0, depth - 1);
    }
    if (values > limits.projectValues) refuse('projectValues');
  }
};

export const parseProject = (bytes: Uint8Array<ArrayBuffer>, { limits, steps, validate }: ProjectFileRules): Project => {
  checkShape(bytes, limits);
  const migrated = migrateProject(parseJson(bytes, entryNames.project), steps);
  if (!migrated.ok) {
    const { error } = migrated;
    switch (error.code) {
      case 'newer-version':
        throw new Refusal({ code: 'newer-schema', fileVersion: error.fileVersion, appVersion: error.appVersion });
      case 'step-failed':
        throw new Refusal({ code: 'migration-failed', fromVersion: error.fromVersion, message: error.message });
      case 'invalid-version':
        throw new Refusal({ code: 'invalid-project', problems: [{ path: '/schemaVersion', message: error.code }] });
    }
  }
  const valid = validate(migrated.value);
  if (!valid.ok) throw new Refusal({ code: 'invalid-project', problems: valid.errors.slice(0, limits.problems) });
  const problems = checkIntegrity(valid.value, limits.problems);
  if (problems.length > 0) throw new Refusal({ code: 'invalid-project', problems });
  return valid.value;
};

/** Null when the bytes are the asset: its hash, its format, and a picture within the pixel cap. */
export const assetProblem = async ({ sha256, ext }: Pick<Asset, 'sha256' | 'ext'>, bytes: Uint8Array<ArrayBuffer>, limits: ProjectFileLimits): Promise<AssetProblem | null> => {
  if (bytes.length > limits.assetBytes) return 'over-limit';
  if (Buffer.from(await webcrypto.subtle.digest('SHA-256', bytes)).toString('hex') !== sha256) return 'damaged';
  const format = sniffFont(bytes) ?? sniffFormat(bytes);
  if (format !== ext) return 'damaged';
  if (format !== 'png' && format !== 'jpg' && format !== 'webp' && format !== 'avif') return null;
  const size = imageSize(bytes, format);
  if (!size || size.width === 0 || size.height === 0) return 'damaged';
  return fitsPixelCap(size) ? null : 'over-limit';
};

export const isThumbnail = (bytes: Uint8Array): boolean => {
  const size = sniffFormat(bytes) === 'png' ? imageSize(bytes, 'png') : null;
  return size !== null && fitsPixelCap(size);
};
