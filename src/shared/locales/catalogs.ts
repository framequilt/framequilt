/// <reference types="vite/types/importMeta.d.ts" />
import type en from './en.json';
import { formatNumber } from './format';

export type MessageKey = keyof typeof en;

declare module 'i18next' {
  // Module augmentation needs an interface.
  interface CustomTypeOptions {
    defaultNS: 'translation';
    keySeparator: false;
    resources: { translation: typeof en };
  }
}

// Every catalog of this folder, so a new language is one more file named by its code, such as pt-BR.json.
const files = import.meta.glob<Record<string, string>>('./*.json', { eager: true, import: 'default' });

/** The i18next options of the page and of the main process. Keys are flat and contain dots, so dots must not split them. */
export const catalogOptions = {
  resources: Object.fromEntries(Object.entries(files).map(([path, translation]) => [path.slice('./'.length, -'.json'.length), { translation }])),
  lng: 'en',
  fallbackLng: 'en',
  keySeparator: false,
  interpolation: { escapeValue: false, alwaysFormat: true },
} as const;

/** The code of every language that has a catalog. */
export const languages = Object.keys(catalogOptions.resources);

const noFormats = (): void => undefined;

/** An i18next plugin that writes every number put into a string in the digits of its language, so no string needs to ask for it. */
export const numberFormatter = {
  type: 'formatter',
  init: noFormats,
  add: noFormats,
  addCached: noFormats,
  format: (value: unknown, _format: string | undefined, language: string | undefined) => (typeof value === 'number' ? formatNumber(value, language) : (value as string)),
} as const;
