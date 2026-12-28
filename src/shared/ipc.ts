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

/** Why a HEIC picture was not decoded: a limit of every image, damage, no decoder on this system, over the time limit, or a PNG over the
 * file size cap. */
export type HeicRefusal = 'file-too-large' | 'too-many-pixels' | 'unreadable' | 'no-decoder' | 'too-slow' | 'png-too-large';

/** The picture as an upright sRGB PNG without the notes of the file (place, date, device), or the reason there is none. */
export type HeicPicture = { png: Uint8Array<ArrayBuffer> } | { refused: HeicRefusal };

/** A badge, shape or object the user keeps for every project; its layer id is also its id in the list. */
export type SavedElement = BadgeLayer | ShapeLayer | ElementLayer;

/** Newest first; `skipped` counts the entries of the file that break a rule. `unreadable` is a file that is there but cannot be read. */
export type SavedElements = { elements: SavedElement[]; skipped: number } | { unreadable: true };

/** Nothing was written: the list holds the most elements it can, or its file would be too large. */
export type ElementsRefusal = { refused: 'full' | 'too-large' };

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
};

export type InvokeChannel = keyof IpcContract;

export const menuActionChannel = 'menu:action';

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
} as const satisfies Record<InvokeChannel, SchemaObject>;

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
  /** Returns a function that removes the listener. */
  onMenuAction: (listener: (id: MenuActionId) => void) => () => void;
};
