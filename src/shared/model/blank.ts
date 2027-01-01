import en from '../locales/en.json' with { type: 'json' };
import type { Project } from './types';

/** Names a new project starts with, in the language of the app. */
export type BlankNames = { language: string; sizeGroup: string; slide: string };

const english: BlankNames = { language: en['settings.language.en'], sizeGroup: en['sizeGroup.phonePortrait'], slide: en['slide.defaultName'].replace('{{number}}', '1') };

export const createBlankProject = (name: string, now: () => Date, newId: () => string, names = english): Project => {
  const timestamp = now().toISOString();
  const groupId = newId();
  return {
    id: newId(),
    name,
    schemaVersion: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    locales: [{ code: 'en', label: names.language, dir: 'ltr', isDefault: true }],
    sizeGroups: [{ id: groupId, label: names.sizeGroup, designSpace: { width: 1320, height: 2868 }, targetSizeIds: ['iphone-6.9'] }],
    slides: [{ id: newId(), groupId, name: names.slide, background: { type: 'solid', colour: '#FFFFFF' }, layers: [] }],
    panoramas: [],
    assets: [],
    settings: { format: 'png', namingTemplate: '{locale}/{store}/{size}/{index}-{slide}' },
  };
};
