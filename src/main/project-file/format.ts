import { constants } from 'node:buffer';
import type { SchemaObject } from 'ajv';
import { assetLimits } from '../../shared/image-bytes';
import type { IntegrityProblem } from '../../shared/model/integrity';
import { migrationSteps, type MigrationStep } from '../../shared/model/migrations';
import schema from '../../shared/model/project.schema.json';
import type { Asset, AssetHash, Id, Point } from '../../shared/model/types';
import { validateProject, type ValidationError, type ValidationResult } from '../validation/project';

export const projectFileExtension = '.fqproj';

export const containerVersion = 1;

export const entryNames = { meta: 'meta.json', thumbnail: 'thumbnail.png', view: 'view.json', project: 'project.json' } as const;

export const assetEntryName = ({ sha256, ext }: Pick<Asset, 'sha256' | 'ext'>): string => `assets/${sha256}.${ext}`;

const mebibyte = 1024 * 1024;
const maxAssets = schema.properties.assets.maxItems;

export const projectFileLimits = {
  /** Every asset at its largest (244 GiB), and 1 GiB for the other entries and the directory. */
  fileBytes: maxAssets * assetLimits.fileBytes + 1024 * mebibyte,
  /** Every asset, the four named entries, and room for what later versions or an archive tool add. */
  entries: maxAssets + 64,
  /** An entry of ours takes 121 bytes, or 149 past 4 GiB: under 1 MiB for the largest project. Long foreign names and comments fit in the rest. */
  directoryBytes: 8 * mebibyte,
  /** The longest legal one is under 2 KiB: a name of 200 characters, each at most six bytes in JSON. */
  metaBytes: 64 * 1024,
  /** A selection of all 500 layers that a slide can hold takes 20 KiB. */
  viewBytes: 64 * 1024,
  /** A PNG of 1024 by 1024 pixels takes 4 MiB without any compression. */
  thumbnailBytes: 8 * mebibyte,
  /** The longest text the JavaScript engine can hold, just under 512 MiB: a larger project cannot be turned into JSON or back at all.
   * 100,000 layers with every field at its longest and 100 characters of text each, and 5000 assets, take 404 MiB. */
  projectBytes: constants.MAX_STRING_LENGTH,
  /** Commas and opening brackets outside strings. 100,000 badges, every field set in all 64 languages, have 15.7 million. */
  projectValues: 17_000_000,
  /** Objects and lists. A layer has at most 5, so 100,000 have 500,000; slides, panoramas, assets and the rest add 13,000. */
  projectObjects: 520_000,
  /** Values of one list: the list of assets is the longest. */
  projectItems: maxAssets,
  /** Fields of one object: a text in every language is the longest, a layer has at most 28. */
  projectMembers: schema.$defs.localisedText.maxProperties,
  /** Different names of fields: about 130 of ours and a code for each language, of which a project lists at most 64. Millions of them
   * would take gigabytes and a minute to parse. */
  projectKeys: 5000,
  /** The longest name is a language code of 35 characters, 210 bytes when each is written as an escape. The engine hashes names over
   * 16,383 characters by their length only, so a few thousand long ones of one length would take minutes. */
  projectKeyBytes: 256,
  /** A project is 6 levels deep; the copy made before a migration calls itself once a level. */
  projectDepth: 64,
  /** The largest file the app lets a user add. */
  assetBytes: assetLimits.fileBytes,
  /** What opening a project may inflate to check its assets, a few seconds of work. The app stores assets as they are, so only a file
   * that another tool packed again can reach it. */
  inflatedAssetBytes: 1024 * mebibyte,
  /** Problems listed for one invalid project. */
  problems: 20,
};
export type ProjectFileLimits = typeof projectFileLimits;

/** What a file is held to. Tests give other values to reach an edge; `validate` takes what the last step makes. */
export type ProjectFileRules = { limits: ProjectFileLimits; steps: readonly MigrationStep[]; validate: (raw: unknown) => ValidationResult };
export const projectFileRules: ProjectFileRules = { limits: projectFileLimits, steps: migrationSteps, validate: validateProject };

/** `damaged` covers bytes that do not match the hash or are not in the format of the extension. */
export type AssetProblem = 'missing' | 'damaged' | 'over-limit';

export type ProjectFileError =
  /** Not a ZIP archive, cut short, or with a directory that contradicts itself. */
  | { code: 'not-a-zip' }
  | { code: 'limit'; limit: keyof ProjectFileLimits }
  | { code: 'encrypted' }
  | { code: 'unsupported-method' }
  | { code: 'duplicate-entry' }
  | { code: 'missing-entry'; entry: string }
  /** Its data does not inflate, or is not of the size or checksum the archive declares. */
  | { code: 'damaged-entry'; entry: string }
  | { code: 'invalid-json'; entry: string }
  | { code: 'invalid-meta'; path: string }
  | { code: 'newer-container'; fileVersion: number; appVersion: number }
  | { code: 'newer-schema'; fileVersion: number; appVersion: number }
  | { code: 'migration-failed'; fromVersion: number; message: string }
  | { code: 'invalid-project'; problems: (ValidationError | IntegrityProblem)[] }
  | { code: 'unusable-asset'; sha256: AssetHash; problem: AssetProblem }
  | { code: 'invalid-thumbnail' }
  /** `systemCode` is the operating system's, such as ENOENT or ENOSPC. */
  | { code: 'unreadable'; systemCode: string }
  | { code: 'unwritable'; systemCode: string };

export type FileResult<T> = { ok: true; value: T } | { ok: false; error: ProjectFileError };

/** Carries a failure up to the exported function, which returns it as a value. */
export class Refusal extends Error {
  constructor(readonly error: ProjectFileError) {
    super(error.code);
  }
}

export const settle = async <T>(run: () => Promise<T>, otherwise: 'unreadable' | 'unwritable'): Promise<FileResult<T>> => {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, error: error.error };
    const systemCode = error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : 'UNKNOWN';
    return { ok: false, error: { code: otherwise, systemCode } };
  }
};

export type ProjectMeta = {
  containerVersion: number;
  appVersion: string;
  schemaVersion: number;
  /** ISO 8601, as are all times of a project. */
  createdAt: string;
  updatedAt: string;
  name: string;
  slideCount: number;
};

/** Where the editor was when the file was saved. Its ids may name things the project no longer has. */
export type ViewState = {
  sizeGroupId: Id;
  slideId: Id;
  selection: Id[];
  section: string;
  /** The language of the content on show; files written before it was kept have none. */
  locale?: string;
  zoom: number;
  scroll: Point;
};

const shared = (name: keyof typeof schema.$defs): SchemaObject => ({ $ref: `${schema.$id}#/$defs/${name}` });

const fileVersion = { type: 'integer', minimum: 1 };

/** All that opening a project needs of `meta.json`. */
export const versionsSchema = {
  type: 'object',
  required: ['containerVersion', 'schemaVersion'],
  properties: { containerVersion: fileVersion, schemaVersion: fileVersion },
} satisfies SchemaObject;

export const metaSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['containerVersion', 'appVersion', 'schemaVersion', 'createdAt', 'updatedAt', 'name', 'slideCount'],
  properties: {
    containerVersion: fileVersion,
    appVersion: { type: 'string', minLength: 1, maxLength: 64 },
    schemaVersion: fileVersion,
    createdAt: shared('timestamp'),
    updatedAt: shared('timestamp'),
    name: schema.properties.name,
    slideCount: { type: 'integer', minimum: 0, maximum: schema.properties.slides.maxItems },
  },
} satisfies SchemaObject;

export const viewSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['sizeGroupId', 'slideId', 'selection', 'section', 'zoom', 'scroll'],
  properties: {
    sizeGroupId: shared('id'),
    slideId: shared('id'),
    selection: { type: 'array', items: shared('id'), maxItems: schema.$defs.slide.properties.layers.maxItems },
    section: shared('slug'),
    locale: shared('localeCode'),
    zoom: { type: 'number', minimum: 0.01, maximum: 100 },
    scroll: {
      type: 'object',
      additionalProperties: false,
      required: ['x', 'y'],
      properties: { x: { type: 'number', minimum: -1e9, maximum: 1e9 }, y: { type: 'number', minimum: -1e9, maximum: 1e9 } },
    },
  },
} satisfies SchemaObject;
