import type { SchemaObject } from 'ajv';
import { labelledMenuActions, menuActions, type MenuActionId } from './menu';
import type { BadgeLayer, ElementLayer, ShapeLayer } from './model/types';

export type Appearance = 'system' | 'dark' | 'light';

export type WindowState = { x: number; y: number; width: number; height: number; maximized: boolean };

/** Recent lists are newest first: up to 12 colours as hex and 6 bundled font ids. */
export type Settings = { appearance: Appearance; language: string; window?: WindowState; recentColours?: string[]; recentFonts?: string[] };

export type SettingsPatch = Partial<Settings>;

export type MenuLabels = Partial<Record<(typeof labelledMenuActions)[number], string>>;

/** An action without a label in `labels` shows its default label; `textFocus` is true while a text field in the page has focus. */
export type MenuState = { enabled: MenuActionId[]; labels?: MenuLabels; textFocus?: boolean };

/** Why an SVG was not drawn: over a size or memory cap, over the time limit, too many drawings already waiting, or not an SVG with
 * a size that can be drawn. */
export type SvgRefusal = 'too-large' | 'too-slow' | 'busy' | 'not-drawable';

/** The drawing as a PNG with transparency, or the reason there is none. */
export type SvgRaster = { png: Uint8Array<ArrayBuffer>; width: number; height: number } | { refused: SvgRefusal };

// withGraphicsBytes caps the drawing process plus what the shared graphics process has grown by since the drawing began.
// emptyPageMs is about twice the longest wait seen behind work that a refused drawing left in the graphics process; drawMs starts after it.
export const svgLimits = {
  bytes: 10 * 1024 * 1024,
  processBytes: 512 * 1024 * 1024,
  withGraphicsBytes: 552 * 1024 * 1024,
  emptyPageMs: 15_000,
  drawMs: 5000,
  waiting: 16,
} as const;

/** Why a HEIC picture was not decoded: a limit of every image, damage, no decoder on this system, over the time limit, a PNG over the
 * file size cap, or too many pictures already waiting. */
export type HeicRefusal = 'file-too-large' | 'too-many-pixels' | 'unreadable' | 'no-decoder' | 'too-slow' | 'png-too-large' | 'busy';

/** The picture as an upright sRGB PNG without the notes of the file (place, date, device), or the reason there is none. */
export type HeicPicture = { png: Uint8Array<ArrayBuffer> } | { refused: HeicRefusal };

/** A badge, shape or object the user keeps for every project; its layer id is also its id in the list. */
export type SavedElement = BadgeLayer | ShapeLayer | ElementLayer;

/** Newest first; `skipped` counts the entries of the file that break a rule. `unreadable` is a file that is there but cannot be read. */
export type SavedElements = { elements: SavedElement[]; skipped: number } | { unreadable: true };

/** Nothing was written: the list holds the most elements it can, or its file would be too large. */
export type ElementsRefusal = { refused: 'full' | 'too-large' };

/** What the page knows of the folder the user watches: a name to show, never a path. `gone` and `too-many` say why the watch ended by itself. */
export type WatchedFolder = { id: number; name: string; state: 'watching' | 'gone' | 'too-many' };

/** A new or changed picture of the watched folder, under its base name; without bytes it is over the file size cap. */
export type WatchedFile = { name: string; bytes: Uint8Array<ArrayBuffer> | null };

export type FolderUpdate = { folder: WatchedFolder | null; file: WatchedFile | null };

export const captureSources = ['simulator', 'android'] as const;
export type CaptureSource = (typeof captureSources)[number];

const captureRefusals = ['no-tool', 'no-device', 'several-devices', 'not-allowed', 'too-slow', 'failed'] as const;
/** Why there is no screenshot: the tool is not installed, there is not exactly one device, the device has not allowed this computer, the
 * time limit, or anything else. */
export type CaptureRefusal = (typeof captureRefusals)[number];

export type Capture = { png: Uint8Array<ArrayBuffer> } | { refused: CaptureRefusal };

export type IpcErrorCode = 'invalid-payload' | 'internal';

export type Result<T> = { ok: true; value: T } | { ok: false; error: { code: IpcErrorCode; message: string } };

export type IpcContract = {
  'app:version': { request: null; response: string };
  'settings:get': { request: null; response: Settings };
  'settings:set': { request: SettingsPatch; response: Settings };
  'menu:setState': { request: MenuState; response: null };
  'svg:rasterise': { request: Uint8Array<ArrayBuffer>; response: SvgRaster };
  'heic:decode': { request: Uint8Array<ArrayBuffer>; response: HeicPicture };
  'elements:list': { request: null; response: SavedElements };
  /** The element is stored under a new id. */
  'elements:save': { request: SavedElement; response: SavedElements | ElementsRefusal };
  'elements:remove': { request: { id: string }; response: SavedElements | ElementsRefusal };
  /** Main opens the folder dialog; a cancelled one leaves the watch as it was and answers null, as does a choice that a stop or a later choice overtook. */
  'folder:choose': { request: null; response: WatchedFolder | null };
  /** The next file that waits. The page asks after each `folderNewsChannel` event until none is left, so one file at a time is in memory. */
  'folder:next': { request: null; response: FolderUpdate };
  /** Looks at the folder again; `nothingNew` is true when no new or changed file was seen. */
  'folder:refresh': { request: null; response: { nothingNew: boolean } };
  'folder:stop': { request: null; response: null };
  /** Takes one screenshot of the one booted simulator or connected device. */
  'capture:take': { request: CaptureSource; response: Capture };
};

export type InvokeChannel = keyof IpcContract;

export const menuActionChannel = 'menu:action';
/** Sent without a payload when the watched folder has files for the page, or its watch has ended. */
export const folderNewsChannel = 'folder:news';

// Every key is optional so the same schema checks both a stored file and a partial update.
export const settingsSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    appearance: { enum: ['system', 'dark', 'light'] },
    language: { type: 'string', maxLength: 35, pattern: '^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$' },
    window: {
      type: 'object',
      additionalProperties: false,
      required: ['x', 'y', 'width', 'height', 'maximized'],
      properties: {
        x: { type: 'integer' },
        y: { type: 'integer' },
        width: { type: 'integer', minimum: 1 },
        height: { type: 'integer', minimum: 1 },
        maximized: { type: 'boolean' },
      },
    },
    recentColours: { type: 'array', maxItems: 12, items: { type: 'string', pattern: '^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$' } },
    recentFonts: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 64, pattern: '^[a-z0-9]+(-[a-z0-9]+)*$' } },
  },
} as const satisfies SchemaObject;

const projectRules = 'urn:framequilt:schema:project:1#/$defs';

// Points at the rules a project's layers follow; main registers them.
export const savedElementSchema = {
  type: 'object',
  discriminator: { propertyName: 'type' },
  oneOf: ['badgeLayer', 'shapeLayer', 'elementLayer'].map((layer) => ({ $ref: `${projectRules}/${layer}` })),
} as const satisfies SchemaObject;

const noPayload = { type: 'null' } as const satisfies SchemaObject;

export const payloadSchemas = {
  'app:version': noPayload,
  'settings:get': noPayload,
  'settings:set': settingsSchema,
  'menu:setState': {
    type: 'object',
    additionalProperties: false,
    required: ['enabled'],
    properties: {
      enabled: { type: 'array', uniqueItems: true, items: { enum: menuActions.map((action) => action.id) } },
      labels: {
        type: 'object',
        additionalProperties: false,
        properties: Object.fromEntries(labelledMenuActions.map((id) => [id, { type: 'string', minLength: 1, maxLength: 200 }])),
      },
      textFocus: { type: 'boolean' },
    },
  },
  // A keyword main adds, as JSON Schema has no type for bytes; the size cap is checked by the handler so it can say why.
  'svg:rasterise': { uint8Array: true },
  'heic:decode': { uint8Array: true },
  'elements:list': noPayload,
  'elements:save': savedElementSchema,
  'elements:remove': { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { $ref: `${projectRules}/id` } } },
  'folder:choose': noPayload,
  'folder:next': noPayload,
  'folder:refresh': noPayload,
  'folder:stop': noPayload,
  'capture:take': { enum: captureSources },
} as const satisfies Record<InvokeChannel, SchemaObject>;

/** The base name of a file that is not hidden; a name with a separator of any system is none. */
export const fileNameSchema = { type: 'string', pattern: '^[^./\\\\][^/\\\\]*$' } as const satisfies SchemaObject;

const watchedFolderSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'name', 'state'],
  properties: { id: { type: 'integer' }, name: { type: 'string', pattern: '^[^/\\\\]*$' }, state: { enum: ['watching', 'gone', 'too-many'] } },
} as const satisfies SchemaObject;

/** Answers that must never carry a path, or the words of a tool, to the page; main checks them before they leave. */
export const answerSchemas: Partial<Record<InvokeChannel, SchemaObject>> = {
  'folder:choose': { anyOf: [{ type: 'null' }, watchedFolderSchema] },
  'folder:next': {
    type: 'object',
    additionalProperties: false,
    required: ['folder', 'file'],
    properties: {
      folder: { anyOf: [{ type: 'null' }, watchedFolderSchema] },
      file: {
        anyOf: [
          { type: 'null' },
          { type: 'object', additionalProperties: false, required: ['name', 'bytes'], properties: { name: fileNameSchema, bytes: { anyOf: [{ type: 'null' }, { uint8Array: true }] } } },
        ],
      },
    },
  },
  'capture:take': {
    anyOf: [
      { type: 'object', additionalProperties: false, required: ['png'], properties: { png: { uint8Array: true } } },
      { type: 'object', additionalProperties: false, required: ['refused'], properties: { refused: { enum: captureRefusals } } },
    ],
  },
};

type Invoke<C extends InvokeChannel> = (
  ...payload: IpcContract[C]['request'] extends null ? [] : [IpcContract[C]['request']]
) => Promise<Result<IpcContract[C]['response']>>;

export type FramequiltApi = {
  getVersion: Invoke<'app:version'>;
  getSettings: Invoke<'settings:get'>;
  setSettings: Invoke<'settings:set'>;
  setMenuState: Invoke<'menu:setState'>;
  rasteriseSvg: Invoke<'svg:rasterise'>;
  decodeHeic: Invoke<'heic:decode'>;
  listElements: Invoke<'elements:list'>;
  saveElement: Invoke<'elements:save'>;
  removeElement: Invoke<'elements:remove'>;
  chooseFolder: Invoke<'folder:choose'>;
  nextFolderFile: Invoke<'folder:next'>;
  refreshFolder: Invoke<'folder:refresh'>;
  stopFolder: Invoke<'folder:stop'>;
  takeCapture: Invoke<'capture:take'>;
  /** Returns a function that removes the listener. */
  onFolderNews: (listener: () => void) => () => void;
  /** Returns a function that removes the listener. */
  onMenuAction: (listener: (id: MenuActionId) => void) => () => void;
};
