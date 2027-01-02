import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateProject } from '../../../../src/main/validation/project';
import { checkIntegrity } from '../../../../src/shared/model/integrity';
import { migrateProject } from '../../../../src/shared/model/migrations';

const fixtures = join(import.meta.dirname, '../../../fixtures/projects');
const load = (path: string): unknown => JSON.parse(readFileSync(join(fixtures, path), 'utf8'));

describe('v1 fixtures', () => {
  const files = readdirSync(join(fixtures, 'v1')).filter((file) => file.endsWith('.json')).map((file) => `v1/${file}`);

  it.each(files)('%s validates', (file) => {
    expect(validateProject(load(file))).toEqual({ ok: true, value: load(file) });
  });

  it.each(files)('%s passes the integrity check', (file) => {
    const result = validateProject(load(file));
    if (!result.ok) throw new Error('fixture must validate');
    expect(checkIntegrity(result.value)).toEqual([]);
  });

  it.each(files)('%s passes through migration unchanged', (file) => {
    expect(migrateProject(load(file))).toEqual({ ok: true, value: load(file) });
  });
});

describe('validateProject', () => {
  const expectedPaths: [string, string][] = [
    ['missing-name', '/name'],
    ['unknown-property', '/colourMode'],
    ['wrong-layer-type', '/slides/0/layers/0/type'],
    ['bad-colour', '/slides/0/background/colour'],
    ['six-glows', '/slides/0/background/glows'],
    ['opacity-above-one', '/slides/0/layers/0/opacity'],
    ['newer-schema-version', '/schemaVersion'],
    ['non-integer-schema-version', '/schemaVersion'],
    ['oversize-text', '/slides/0/layers/0/content/en'],
    ['bad-hash', '/assets/0/sha256'],
    ['linear-gradient-with-centre', '/slides/0/background/x'],
    ['image-scale-below-one', '/slides/0/background/scale'],
    ['badge-label-not-localised', '/slides/0/layers/0/label'],
    ['empty-slide-name', '/slides/0/name'],
    ['impossible-timestamp', '/createdAt'],
    ['star-points-out-of-range', '/slides/0/layers/0/starPoints'],
    ['text-size-below-range', '/slides/0/layers/0/size'],
    ['flip-not-boolean', '/slides/0/layers/0/flipX'],
  ];

  it('has an expected path for every invalid fixture', () => {
    const names = readdirSync(join(fixtures, 'invalid')).map((file) => file.replace(/\.json$/, ''));
    expect(names.sort()).toEqual(expectedPaths.map(([name]) => name).sort());
  });

  it.each(expectedPaths)('rejects %s at %s', (name, path) => {
    const result = validateProject(load(`invalid/${name}.json`));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.map((error) => error.path)).toContain(path);
    for (const error of result.errors) expect(error.message).not.toBe('');
  });

  it.each([null, 'project', 42, []])('rejects a non-object root %j', (raw) => {
    expect(validateProject(raw)).toMatchObject({ ok: false, errors: [{ path: '' }] });
  });
});
