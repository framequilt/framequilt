import { describe, expect, it } from 'vitest';
import { currentSchemaVersion, migrateProject, type MigrationStep } from '../../../../../src/shared/model/migrations';

const steps: MigrationStep[] = [
  (project) => ({ ...project, trail: [...(project.trail as string[]), 'one'] }),
  (project) => ({ ...project, trail: [...(project.trail as string[]), 'two'] }),
];

describe('migrateProject', () => {
  it('knows schema version 1 today', () => {
    expect(currentSchemaVersion).toBe(1);
  });

  it('runs every step from the file version in order and bumps the version', () => {
    expect(migrateProject({ schemaVersion: 1, trail: [] }, steps)).toEqual({ ok: true, value: { schemaVersion: 3, trail: ['one', 'two'] } });
  });

  it('gives a project of the current version back without a copy', () => {
    const raw = { schemaVersion: 3, trail: [] };
    const result = migrateProject(raw, steps);
    expect(result.ok && result.value).toBe(raw);
  });

  it('runs only the steps after the file version', () => {
    expect(migrateProject({ schemaVersion: 2, trail: [] }, steps)).toEqual({ ok: true, value: { schemaVersion: 3, trail: ['two'] } });
  });

  it('refuses a file newer than the app and names both versions', () => {
    expect(migrateProject({ schemaVersion: 4 }, steps)).toEqual({ ok: false, error: { code: 'newer-version', fileVersion: 4, appVersion: 3 } });
  });

  it.each([
    ['no version', {}],
    ['a fractional version', { schemaVersion: 1.5 }],
    ['a string version', { schemaVersion: '1' }],
    ['version zero', { schemaVersion: 0 }],
    ['a non-object', 'project'],
    ['null', null],
    ['an array', [1]],
  ])('refuses input with %s', (_name, raw) => {
    expect(migrateProject(raw, steps)).toEqual({ ok: false, error: { code: 'invalid-version' } });
  });

  it('returns a typed error and leaves the input untouched when a step throws', () => {
    const raw = { schemaVersion: 1, trail: ['start'] };
    const failing: MigrationStep[] = [
      (project) => {
        (project.trail as string[]).push('half done');
        throw new Error('bad data');
      },
    ];
    expect(migrateProject(raw, failing)).toEqual({ ok: false, error: { code: 'step-failed', fromVersion: 1, message: 'bad data' } });
    expect(raw).toEqual({ schemaVersion: 1, trail: ['start'] });
  });
});
