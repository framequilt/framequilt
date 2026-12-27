import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateProject } from '../../../../src/main/validation/project';
import { checkIntegrity } from '../../../../src/shared/model/integrity';

describe('render fixtures', () => {
  it.each(['backgrounds', 'text', 'devices', 'elements', 'strip', 'golden', 'fonts', 'type'])('%s.json is a valid project with no integrity problems', async (name) => {
    const raw: unknown = JSON.parse(await readFile(join(import.meta.dirname, '../../../fixtures/render', `${name}.json`), 'utf8'));
    const result = validateProject(raw);
    expect(result.ok ? [] : result.errors).toEqual([]);
    expect(result.ok && checkIntegrity(result.value)).toEqual([]);
  });
});
