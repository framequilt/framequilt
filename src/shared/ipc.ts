import type { SchemaObject } from 'ajv';
import { labelledMenuActions, menuActions, type MenuActionId } from './menu';

export type Appearance = 'system' | 'dark' | 'light';

export type WindowState = { x: number; y: number; width: number; height: number; maximized: boolean };

/** Recent lists are newest first: up to 12 colours as hex and 6 bundled font ids. */
export type Settings = { appearance: Appearance; language: string; window?: WindowState; recentColours?: string[]; recentFonts?: string[] };

export type SettingsPatch = Partial<Settings>;

export type MenuLabels = Partial<Record<(typeof labelledMenuActions)[number], string>>;

/** An action without a label in `labels` shows its default label; `textFocus` is true while a text field in the page has focus. */
export type MenuState = { enabled: MenuActionId[]; labels?: MenuLabels; textFocus?: boolean };

export type IpcErrorCode = 'invalid-payload' | 'internal';

export type Result<T> = { ok: true; value: T } | { ok: false; error: { code: IpcErrorCode; message: string } };

export type IpcContract = {
  'app:version': { request: null; response: string };
  'settings:get': { request: null; response: Settings };
  'settings:set': { request: SettingsPatch; response: Settings };
  'menu:setState': { request: MenuState; response: null };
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
} as const satisfies Record<InvokeChannel, SchemaObject>;

type Invoke<C extends InvokeChannel> = (
  ...payload: IpcContract[C]['request'] extends null ? [] : [IpcContract[C]['request']]
) => Promise<Result<IpcContract[C]['response']>>;

export type FramequiltApi = {
  getVersion: Invoke<'app:version'>;
  getSettings: Invoke<'settings:get'>;
  setSettings: Invoke<'settings:set'>;
  setMenuState: Invoke<'menu:setState'>;
  /** Returns a function that removes the listener. */
  onMenuAction: (listener: (id: MenuActionId) => void) => () => void;
};
