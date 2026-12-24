import { describe, expect, it } from 'vitest';
import { validateProject } from '../../../../src/main/validation/project';
import { createBlankProject } from '../../../../src/shared/model/blank';
import { checkIntegrity } from '../../../../src/shared/model/integrity';

const fixedIds = (): (() => string) => {
  let next = 0;
  return () => `00000000-0000-4000-8000-${(++next).toString().padStart(12, '0')}`;
};
const now = () => new Date('2026-05-01T12:00:00.000Z');

describe('createBlankProject', () => {
  it('returns a project that validates and passes the integrity check', () => {
    const project = createBlankProject('Harbour notes', now, fixedIds());
    expect(validateProject(project)).toEqual({ ok: true, value: project });
    expect(checkIntegrity(project)).toEqual([]);
  });

  it('has one default locale, one phone portrait group and one solid slide', () => {
    const project = createBlankProject('Harbour notes', now, fixedIds());
    expect(project).toMatchObject({
      name: 'Harbour notes',
      createdAt: '2026-05-01T12:00:00.000Z',
      updatedAt: '2026-05-01T12:00:00.000Z',
      locales: [{ code: 'en', isDefault: true }],
      sizeGroups: [{ designSpace: { width: 1320, height: 2868 } }],
      slides: [{ background: { type: 'solid' }, layers: [] }],
    });
    expect(project.slides[0]?.groupId).toBe(project.sizeGroups[0]?.id);
  });

  it('is the same for the same clock and id source', () => {
    expect(createBlankProject('A', now, fixedIds())).toEqual(createBlankProject('A', now, fixedIds()));
  });
});
