/// <reference types="vite/types/importMeta.d.ts" />
import { validateElementPack } from '../../../shared/elements/validate';
import pack from './pack.json';

const checked = validateElementPack(pack);
if (!checked.ok) throw new Error(`The bundled elements are not a valid pack: ${checked.errors.join('; ')}`);

/** The objects that ship with the app, drawn by `pnpm elements` from art/elements. */
export const elementPack = checked.value;

const urls: Partial<Record<string, string>> = import.meta.glob<string>('./*.webp', { query: '?no-inline', import: 'default', eager: true });

/** Where the app's own copy of a bundled image is; `file` is its path in the pack. */
export const elementUrl = (file: string): string | undefined => urls[`./${file}`];
