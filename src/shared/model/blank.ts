import type { Project } from './types';

export const createBlankProject = (name: string, now: () => Date, newId: () => string): Project => {
  const timestamp = now().toISOString();
  const groupId = newId();
  return {
    id: newId(),
    name,
    schemaVersion: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    locales: [{ code: 'en', label: 'English', dir: 'ltr', isDefault: true }],
    sizeGroups: [{ id: groupId, label: 'Phone portrait', designSpace: { width: 1320, height: 2868 }, targetSizeIds: ['iphone-6.9'] }],
    slides: [{ id: newId(), groupId, name: 'Slide 1', background: { type: 'solid', colour: '#FFFFFF' }, layers: [] }],
    panoramas: [],
    assets: [],
    settings: { format: 'png', namingTemplate: '{locale}/{store}/{size}/{index}-{slide}' },
  };
};
