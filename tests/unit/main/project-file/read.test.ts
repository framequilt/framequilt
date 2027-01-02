import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRaw } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectFileExtension, projectFileLimits, projectFileRules, type ProjectFileError, type ProjectFileLimits } from '../../../../src/main/project-file/format';
import { readProjectAsset, readProjectFile, readProjectSummary } from '../../../../src/main/project-file/read';
import { validateProject } from '../../../../src/main/validation/project';
import type { Project } from '../../../../src/shared/model/types';
import { rawZip, type RawEntry } from './raw-zip';
import { fixtures, greyPng, sample, sha256, thumbnail, viewOf } from './samples';

vi.mock('node:zlib', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:zlib')>();
  return { ...actual, inflateRaw: vi.fn(actual.inflateRaw) };
});

const json = (value: unknown): Buffer => Buffer.from(JSON.stringify(value));
const withLimits = (limits: Partial<ProjectFileLimits>) => ({ ...projectFileRules, limits: { ...projectFileLimits, ...limits } });

const source = sample('full');
const { project } = source;
const meta = { containerVersion: 1, appVersion: '0.1.0', schemaVersion: 1, createdAt: project.createdAt, updatedAt: project.updatedAt, name: project.name, slideCount: project.slides.length };
const honest: RawEntry[] = [
  { name: 'meta.json', data: json(meta) },
  { name: 'thumbnail.png', data: thumbnail },
  { name: 'view.json', data: json(viewOf(project)) },
  { name: 'project.json', data: json(project), method: 8 },
  ...project.assets.map(({ sha256: hash, ext }) => ({ name: `assets/${hash}.${ext}`, data: source.files.get(hash) ?? new Uint8Array() })),
];
/** The honest entries with some fields of one changed. */
const altered = (name: string, change: Partial<RawEntry>): RawEntry[] => honest.map((entry) => (entry.name === name ? { ...entry, ...change } : entry));
const without = (name: string): RawEntry[] => honest.filter((entry) => entry.name !== name);

const asset = project.assets[0] ?? { sha256: '', ext: 'png' as const };
const assetName = `assets/${asset.sha256}.${asset.ext}`;
const withAsset = (data: Uint8Array): RawEntry[] => altered(assetName, { data });

describe('reading a project file', () => {
  let dir: string;
  let file: string;
  const put = async (bytes: Uint8Array): Promise<void> => {
    await writeFile(file, bytes);
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'framequilt-read-'));
    await mkdir(join(dir, 'inner'));
    file = join(dir, 'inner', 'set.fqproj');
  });

  // No file may ever make the reader write, inside its folder or next to it.
  afterEach(async () => {
    const names = await readdir(dir, { recursive: true });
    await rm(dir, { recursive: true, force: true });
    expect(names.filter((name) => name !== 'inner' && name !== join('inner', 'set.fqproj'))).toEqual([]);
  });

  it('uses the extension .fqproj', () => {
    expect(projectFileExtension).toBe('.fqproj');
  });

  // This file holds the promise that files of version 1 stay readable. Never build it again.
  it('opens the version 1 file kept with the fixtures', async () => {
    const path = join(fixtures, 'full.fqproj');
    const described = JSON.parse(await readFile(join(fixtures, 'full.json'), 'utf8')) as Project;
    const opened = await readProjectFile(path);
    if (!opened.ok) throw new Error(opened.error.code);
    const { project: read, assets, unusableAssets } = opened.value;
    expect([assets.length, unusableAssets]).toEqual([6, []]);
    // The JSON fixture has placeholders where the file has the hashes of its pictures.
    const placed = read.assets.reduce((text, { sha256: hash }, index) => text.replaceAll(hash, described.assets[index]?.sha256 ?? ''), JSON.stringify(read));
    expect(JSON.parse(placed)).toEqual(described);
    expect(opened.value.view).toEqual(viewOf(described));
    expect(opened.value.meta).toEqual(meta);
    for (const entry of read.assets) expect(await readProjectAsset(path, entry)).toMatchObject({ ok: true });
  });

  it.each(['../../evil.txt', '/etc/evil', '..\\..\\evil.txt', 'C:\\evil.txt', 'assets/../../evil.png', 'project.json\0.png', 'notes/later.json', 'assets/'])(
    'skips the unknown entry %j',
    async (name) => {
      await put(rawZip([{ name, data: Buffer.from('evil') }, ...honest]));
      expect(await readProjectFile(file)).toMatchObject({ ok: true, value: { project, unusableAssets: [] } });
    },
  );

  it('reads an archive with ZIP64 records and a comment', async () => {
    await put(rawZip(honest.map((entry) => ({ ...entry, zip64: true })), { zip64: true, comment: 'packed again' }));
    expect(await readProjectFile(file)).toMatchObject({ ok: true, value: { project, unusableAssets: [] } });
  });

  it('reads assets that another tool deflated, up to a total', async () => {
    await put(rawZip(honest.map((entry) => ({ ...entry, method: 8 }))));
    expect(await readProjectFile(file)).toMatchObject({ ok: true, value: { unusableAssets: [] } });
    const first = source.files.get(asset.sha256)?.length ?? 0;
    const capped = await readProjectFile(file, withLimits({ inflatedAssetBytes: first }));
    expect(capped.ok && [capped.value.assets, capped.value.unusableAssets.map(({ problem }) => problem)]).toEqual([[asset.sha256], project.assets.slice(1).map(() => 'over-limit')]);
  });

  const bomb = Buffer.alloc(4 * 1024 * 1024, 0x20);
  const refused: [string, Uint8Array, ProjectFileError, Partial<ProjectFileLimits>?][] = [
    ['an empty file', new Uint8Array(), { code: 'not-a-zip' }],
    ['a text file', Buffer.from('not an archive, only a long enough line of text'), { code: 'not-a-zip' }],
    ['a file cut in the middle', rawZip(honest).subarray(0, 2000), { code: 'not-a-zip' }],
    ['a file cut by one byte', rawZip(honest).subarray(0, -1), { code: 'not-a-zip' }],
    ['a directory that counts too few entries', rawZip(honest, { count: 2 }), { code: 'not-a-zip' }],
    ['entries that share their data', rawZip([...honest, { name: 'copy', data: new Uint8Array(), offset: 0 }]), { code: 'not-a-zip' }],
    ['an entry that starts past the end', rawZip(altered('meta.json', { offset: 0x7fffffff })), { code: 'not-a-zip' }],
    ['a file over the file limit', rawZip(honest), { code: 'limit', limit: 'fileBytes' }, { fileBytes: 1000 }],
    ['too many entries', rawZip(honest), { code: 'limit', limit: 'entries' }, { entries: honest.length - 1 }],
    ['too many entries behind a small count', rawZip(honest, { count: 1 }), { code: 'limit', limit: 'entries' }, { entries: honest.length - 1 }],
    ['a directory that is too long', rawZip([...honest, { name: 'n'.repeat(5000), data: new Uint8Array() }]), { code: 'limit', limit: 'directoryBytes' }, { directoryBytes: 5000 }],
    ['a name that comes twice', rawZip([...honest, { name: 'project.json', data: json({}) }]), { code: 'duplicate-entry' }],
    ['an encrypted entry', rawZip(altered('project.json', { flags: 1 })), { code: 'encrypted' }],
    ['an unknown compression method', rawZip(altered('project.json', { method: 14 })), { code: 'unsupported-method' }],
    ['no meta.json', rawZip(without('meta.json')), { code: 'missing-entry', entry: 'meta.json' }],
    ['no project.json', rawZip(without('project.json')), { code: 'missing-entry', entry: 'project.json' }],
    ['a meta.json over its limit', rawZip(altered('meta.json', { data: bomb, method: 8 })), { code: 'limit', limit: 'metaBytes' }],
    ['a small entry that inflates past its limit', rawZip(altered('project.json', { data: bomb })), { code: 'limit', limit: 'projectBytes' }, { projectBytes: 1024 * 1024 }],
    ['a declared size below the data', rawZip(altered('project.json', { data: bomb, declaredBytes: 100 })), { code: 'damaged-entry', entry: 'project.json' }],
    ['a declared size of nothing', rawZip(altered('project.json', { declaredBytes: 0 })), { code: 'damaged-entry', entry: 'project.json' }],
    ['a declared size above the data', rawZip(altered('project.json', { declaredBytes: 1_000_000 })), { code: 'damaged-entry', entry: 'project.json' }],
    ['a stored entry of another size than declared', rawZip(altered('meta.json', { declaredBytes: 10 })), { code: 'damaged-entry', entry: 'meta.json' }],
    ['a wrong checksum', rawZip(altered('project.json', { crc: 1 })), { code: 'damaged-entry', entry: 'project.json' }],
    ['another name at the entry than in the directory', rawZip(altered('project.json', { localName: 'project.jsom' })), { code: 'damaged-entry', entry: 'project.json' }],
    ['a meta.json that is no JSON', rawZip(altered('meta.json', { data: Buffer.from('{') })), { code: 'invalid-json', entry: 'meta.json' }],
    ['a project.json that is no JSON', rawZip(altered('project.json', { data: Buffer.from('{"id":') })), { code: 'invalid-json', entry: 'project.json' }],
    ['a project.json that is no UTF-8', rawZip(altered('project.json', { data: Buffer.from([0x22, 0xff, 0x22]) })), { code: 'invalid-json', entry: 'project.json' }],
    ['a meta.json with a wrong container version', rawZip(altered('meta.json', { data: json({ ...meta, containerVersion: 0 }) })), { code: 'invalid-meta', path: '/containerVersion' }],
    ['a meta.json with a wrong schema version', rawZip(altered('meta.json', { data: json({ ...meta, schemaVersion: '1' }) })), { code: 'invalid-meta', path: '/schemaVersion' }],
    ['a project.json with a colon that has no field name', rawZip(altered('project.json', { data: Buffer.from(`{:${'['.repeat(100)}`) })), { code: 'invalid-json', entry: 'project.json' }],
    ['a project.json nested without end', rawZip(altered('project.json', { data: Buffer.from('['.repeat(200_000) + ']'.repeat(200_000)) })), { code: 'limit', limit: 'projectDepth' }],
    ['a project.json of too many values', rawZip(altered('project.json', { data: Buffer.from(`[${'{},'.repeat(2000)}{}]`) })), { code: 'limit', limit: 'projectValues' }, { projectValues: 1000 }],
    ['a project.json with an endless list', rawZip(altered('project.json', { data: Buffer.from(`[${'0,'.repeat(5000)}0]`) })), { code: 'limit', limit: 'projectItems' }],
    ['a project.json of too many field names', rawZip(altered('project.json', { data: Buffer.from(`{"a":{"b":0},"c\\"":0}`) })), { code: 'limit', limit: 'projectKeys' }, { projectKeys: 2 }],
    ['a project.json of too many objects', rawZip(altered('project.json', { data: Buffer.from(`[${'{},'.repeat(2000)}[]]`) })), { code: 'limit', limit: 'projectObjects' }, { projectObjects: 2001 }],
    ['a project.json with an object of too many fields', rawZip(altered('project.json', { data: json({ ...project, more: Object.fromEntries(Array.from({ length: 65 }, (_, index) => [index, 0])) }) })), { code: 'limit', limit: 'projectMembers' }],
    ['a newer container', rawZip(altered('meta.json', { data: json({ containerVersion: 3, layout: 'unknown' }) })), { code: 'newer-container', fileVersion: 3, appVersion: 1 }],
    ['a newer schema in meta.json', rawZip(altered('meta.json', { data: json({ ...meta, schemaVersion: 4, extra: true }) })), { code: 'newer-schema', fileVersion: 4, appVersion: 1 }],
    ['a newer schema in project.json', rawZip(altered('project.json', { data: json({ schemaVersion: 2 }) })), { code: 'newer-schema', fileVersion: 2, appVersion: 1 }],
  ];

  it.each(refused)('refuses %s', async (_name, bytes, error, limits) => {
    await put(bytes);
    expect(await readProjectFile(file, withLimits(limits ?? {}))).toEqual({ ok: false, error });
  });

  it.each([1, 21, 30, 400, 1500])('never throws on a file cut after %i bytes', async (length) => {
    await put(rawZip(honest).subarray(0, length));
    expect(await readProjectFile(file)).toEqual({ ok: false, error: { code: 'not-a-zip' } });
  });

  it('does not count brackets and commas inside texts', async () => {
    const named = { ...project, name: '[{,"\\'.repeat(30) };
    const values = JSON.stringify(project).replace(/"(\\.|[^"\\])*"/g, '').replace(/[^,[{]/g, '').length;
    await put(rawZip(altered('project.json', { data: json(named) })));
    expect(await readProjectFile(file, withLimits({ projectValues: values }))).toMatchObject({ ok: true, value: { project: { name: named.name } } });
  });

  // The sizes are such that work which grows with the square of the text takes seconds here, so it fails a test and does not hang the run.
  const name = 'a'.repeat(200);
  const times = 64_000_000;
  it.each<[string, () => string, ProjectFileError]>([
    ['many colons after one text', () => `"${name}"${':'.repeat(times)}`, { code: 'invalid-json', entry: 'project.json' }],
    ['many values after one field name', () => `{"${name}"${':0'.repeat(times * 0.75)}}`, { code: 'invalid-json', entry: 'project.json' }],
    ['many colons later in the list than one text', () => `["${name}",${':'.repeat(times)}]`, { code: 'invalid-json', entry: 'project.json' }],
    // The engine hashes a text over 16,383 characters by its length only, so all of these names meet in one place of a table.
    [
      'many long field names of one length',
      () => `[${Array.from({ length: 60 }, (_, row) => `{${Array.from({ length: 50 }, (_field, index) => `"${'a'.repeat(16_380)}${String(1000 + row * 50 + index)}":0`).join(',')}}`).join(',')}]`,
      { code: 'limit', limit: 'projectKeyBytes' },
    ],
  ])('answers soon to a project.json of %s', async (_name, text, error) => {
    await put(rawZip(altered('project.json', { data: Buffer.from(text()), method: 8 })));
    const start = performance.now();
    const result = await readProjectFile(file);
    expect(performance.now() - start).toBeLessThan(2000);
    expect(result).toEqual({ ok: false, error });
  }, 30_000);

  it('takes a field name at the limit and refuses one a byte over it', async () => {
    await put(rawZip(honest));
    // The longest names of the sample are as long as this.
    const longest = Math.max(...[...JSON.stringify(project).matchAll(/"([^"\\]*)":/g)].map(([, field]) => field?.length ?? 0));
    expect(await readProjectFile(file, withLimits({ projectKeyBytes: longest }))).toMatchObject({ ok: true });
    expect(await readProjectFile(file, withLimits({ projectKeyBytes: longest - 1 }))).toEqual({ ok: false, error: { code: 'limit', limit: 'projectKeyBytes' } });
  });

  it.each<[string, Record<string, unknown>]>([
    ['an app version that is too long', { appVersion: 'v'.repeat(65) }],
    ['a slide count below zero', { slideCount: -1 }],
    ['an empty name', { name: '' }],
  ])('opens a project whose meta.json has %s, which only the summary refuses', async (_name, change) => {
    await put(rawZip(altered('meta.json', { data: json({ ...meta, ...change }) })));
    const appVersion = 'appVersion' in change ? null : meta.appVersion;
    expect(await readProjectFile(file)).toMatchObject({ ok: true, value: { project, meta: { ...meta, appVersion }, unusableAssets: [] } });
    expect(await readProjectSummary(file)).toEqual({ ok: false, error: { code: 'invalid-meta', path: `/${Object.keys(change).join()}` } });
  });

  it('stops inflating an entry at the size it declares', async () => {
    await put(rawZip(altered('project.json', { data: bomb, method: 8, declaredBytes: json(project).length })));
    const inflated: unknown[] = [];
    const actual = vi.mocked(inflateRaw).getMockImplementation();
    vi.mocked(inflateRaw).mockImplementationOnce((data, options, callback) => {
      actual?.(data, options, (error, bytes) => {
        inflated.push(error && 'code' in error ? error.code : bytes.length);
        callback(error, bytes);
      });
    });
    expect(await readProjectFile(file)).toEqual({ ok: false, error: { code: 'damaged-entry', entry: 'project.json' } });
    expect(inflated).toEqual(['ERR_BUFFER_TOO_LARGE']);
  });

  it('counts objects and lists up to the limit', async () => {
    const objects = JSON.stringify(project).replace(/"(\\.|[^"\\])*"/g, '').replace(/[^[{]/g, '').length;
    await put(rawZip(honest));
    expect(await readProjectFile(file, withLimits({ projectObjects: objects }))).toMatchObject({ ok: true });
    expect(await readProjectFile(file, withLimits({ projectObjects: objects - 1 }))).toEqual({ ok: false, error: { code: 'limit', limit: 'projectObjects' } });
  });

  it('takes a text in as many languages as the schema allows', async () => {
    const text = Object.fromEntries(Array.from({ length: 64 }, (_, index) => [index === 0 ? 'en' : `en-${String(index)}`, 'Hello']));
    const spoken = structuredClone(project);
    for (const layer of spoken.slides.flatMap((slide) => slide.layers)) if (layer.type === 'text') layer.content = text;
    await put(rawZip(altered('project.json', { data: json(spoken) })));
    expect(await readProjectFile(file)).toMatchObject({ ok: true, value: { project: spoken } });
  });

  it('describes the project by what it holds, not by what meta.json says of it', async () => {
    await put(rawZip(altered('meta.json', { data: json({ ...meta, name: 'Another', slideCount: 99, createdAt: '2001-01-01T00:00:00Z', updatedAt: '2001-01-01T00:00:00Z' }) })));
    expect(await readProjectFile(file)).toMatchObject({ ok: true, value: { meta } });
    expect(await readProjectSummary(file)).toMatchObject({ ok: true, value: { meta: { name: 'Another', slideCount: 99 } } });
  });

  it('ignores fields of meta.json and view.json that it does not know', async () => {
    const view = viewOf(project);
    const later = { ...view, scroll: { ...view.scroll, z: 1 }, rulers: true };
    await put(rawZip(altered('view.json', { data: json(later) }).map((entry) => (entry.name === 'meta.json' ? { ...entry, data: json({ ...meta, tags: ['later'] }) } : entry))));
    const opened = await readProjectFile(file);
    expect(opened.ok && [opened.value.meta, opened.value.view]).toEqual([meta, view]);
    const summary = await readProjectSummary(file);
    expect(summary.ok && summary.value.meta).toEqual(meta);
  });

  it('reports what is wrong with a project, a bounded number of problems', async () => {
    await put(rawZip(altered('project.json', { data: json({ ...project, name: '' }) })));
    expect(await readProjectFile(file)).toMatchObject({ ok: false, error: { code: 'invalid-project', problems: [{ path: '/name' }] } });
    await put(rawZip(altered('project.json', { data: json({ ...project, assets: [] }) })));
    const result = await readProjectFile(file, withLimits({ problems: 3 }));
    expect(!result.ok && result.error.code === 'invalid-project' && result.error.problems).toMatchObject([{ kind: 'missing-asset' }, { kind: 'missing-asset' }, { kind: 'missing-asset' }]);
  });

  describe('of an older schema version', () => {
    const rename = (raw: Record<string, unknown>): Record<string, unknown> => ({ ...raw, name: `${String(raw.name)} (moved)` });
    // The schema knows version 1 only, so what the step makes is checked as if it were that.
    const validate = (raw: unknown) => validateProject({ ...(raw as object), schemaVersion: 1 });

    it('runs the migration chain', async () => {
      await put(rawZip(honest));
      expect(await readProjectFile(file, { ...projectFileRules, steps: [rename], validate })).toMatchObject({ ok: true, value: { project: { name: `${project.name} (moved)` } } });
    });

    it('reports the step that failed', async () => {
      await put(rawZip(honest));
      const steps = [
        () => {
          throw new Error('bad data');
        },
      ];
      expect(await readProjectFile(file, { ...projectFileRules, steps, validate })).toEqual({ ok: false, error: { code: 'migration-failed', fromVersion: 1, message: 'bad data' } });
    });
  });

  it.each<[string, RawEntry[]]>([
    ['missing', without('view.json')],
    ['not JSON', altered('view.json', { data: Buffer.from('zoom') })],
    ['of another shape', altered('view.json', { data: json({ zoom: 1 }) })],
    ['in no language', altered('view.json', { data: json({ ...viewOf(project), locale: '../en' }) })],
    ['too large', altered('view.json', { data: bomb, method: 8 })],
    ['damaged', altered('view.json', { crc: 1 })],
  ])('opens without a view state that is %s', async (_name, entries) => {
    await put(rawZip(entries));
    expect(await readProjectFile(file)).toMatchObject({ ok: true, value: { view: null, project } });
  });

  it.each<[string, RawEntry[], string]>([
    ['is not there', without(assetName), 'missing'],
    ['does not match its hash', withAsset(greyPng(250)), 'damaged'],
    ['is a nested archive', withAsset(rawZip(honest)), 'damaged'],
    ['has a wrong checksum', altered(assetName, { crc: 1 }), 'damaged'],
    ['declares more than the limit', altered(assetName, { declaredBytes: 0x7fffffff }), 'over-limit'],
    ['inflates past its declared size', altered(assetName, { data: bomb, method: 8, declaredBytes: 10 }), 'damaged'],
  ])('opens the rest of a project whose picture %s', async (_name, entries, problem) => {
    await put(rawZip(entries));
    const rest = project.assets.slice(1).map((entry) => entry.sha256);
    expect(await readProjectFile(file)).toMatchObject({ ok: true, value: { project, assets: rest, unusableAssets: [{ sha256: asset.sha256, problem }] } });
    expect(await readProjectAsset(file, asset)).toEqual({ ok: false, error: { code: 'unusable-asset', sha256: asset.sha256, problem } });
  });

  it.each<[string, Uint8Array, 'png' | 'svg' | 'ttf', string]>([
    ['whose bytes are of another format', greyPng(1), 'svg', 'damaged'],
    ['that is a nested archive under its own hash', rawZip(honest), 'png', 'damaged'],
    ['that is no font', Buffer.from('plain text'), 'ttf', 'damaged'],
    ['of no size', greyPng(1, { width: 0, height: 4 }), 'png', 'damaged'],
    ['of more pixels than the app takes', greyPng(1, { width: 16_000, height: 16_000 }), 'png', 'over-limit'],
  ])('refuses an asset %s', async (_name, data, ext, problem) => {
    const wanted = { sha256: sha256(data), ext };
    await put(rawZip([...honest, { name: `assets/${wanted.sha256}.${ext}`, data }]));
    expect(await readProjectAsset(file, wanted)).toEqual({ ok: false, error: { code: 'unusable-asset', sha256: wanted.sha256, problem } });
  });

  it('gives a summary without reading the project or its assets', async () => {
    await put(rawZip([{ name: 'meta.json', data: json(meta) }, { name: 'project.json', data: Buffer.from('{') }]));
    expect(await readProjectSummary(file)).toEqual({ ok: true, value: { meta, thumbnail: null } });
  });

  it.each<[string, Partial<RawEntry>]>([
    ['no PNG', { data: Buffer.from('plain text') }],
    ['too large', { data: bomb, method: 8, declaredBytes: 0x7fffffff }],
    ['of too many pixels', { data: greyPng(1, { width: 16_000, height: 16_000 }) }],
  ])('gives a summary without a thumbnail that is %s', async (_name, change) => {
    await put(rawZip(altered('thumbnail.png', change)));
    expect(await readProjectSummary(file)).toEqual({ ok: true, value: { meta, thumbnail: null } });
  });

  it('refuses a newer file in the summary too', async () => {
    await put(rawZip(altered('meta.json', { data: json({ ...meta, containerVersion: 2 }) })));
    expect(await readProjectSummary(file)).toEqual({ ok: false, error: { code: 'newer-container', fileVersion: 2, appVersion: 1 } });
  });

  it('gives the code of the system when the file is not there, and refuses a folder', async () => {
    expect(await readProjectFile(file)).toEqual({ ok: false, error: { code: 'unreadable', systemCode: 'ENOENT' } });
    expect(await readProjectFile(dir)).toEqual({ ok: false, error: { code: 'not-a-zip' } });
  });

  it('leaves the file as it is', async () => {
    const bytes = rawZip(honest);
    await put(bytes);
    await readProjectFile(file);
    expect((await readFile(file)).equals(bytes)).toBe(true);
  });
});
