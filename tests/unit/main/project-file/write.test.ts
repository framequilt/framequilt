import { mkdtemp, open, readdir, readFile, rename, rm, writeFile, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectFileLimits, projectFileRules, type ProjectFileLimits } from '../../../../src/main/project-file/format';
import { readProjectAsset, readProjectFile, readProjectSummary } from '../../../../src/main/project-file/read';
import { writeProjectFile } from '../../../../src/main/project-file/write';
import type { Project } from '../../../../src/shared/model/types';
import { rawEntries } from './raw-zip';
import { contentOf, greyPng, sample, sha256, thumbnail, viewOf, type Sample } from './samples';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, open: vi.fn(actual.open), rename: vi.fn(actual.rename) };
});

const withLimits = (limits: Partial<ProjectFileLimits>) => ({ ...projectFileRules, limits: { ...projectFileLimits, ...limits } });

const systemError = (code: string): Error => Object.assign(new Error(code), { code });

describe('writeProjectFile', () => {
  let dir: string;
  let target: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'framequilt-write-'));
    target = join(dir, 'set.fqproj');
  });

  afterEach(async () => {
    vi.mocked(open).mockClear();
    await rm(dir, { recursive: true, force: true });
  });

  it.each(['full', 'minimal'] as const)('gives the %s project, its view and its assets back', async (name) => {
    const source = sample(name);
    expect(await writeProjectFile(target, contentOf(source))).toEqual({ ok: true, value: undefined });
    expect(await readProjectFile(target)).toEqual({
      ok: true,
      value: {
        meta: {
          containerVersion: 1,
          appVersion: '0.1.0',
          schemaVersion: 1,
          createdAt: source.project.createdAt,
          updatedAt: source.project.updatedAt,
          name: source.project.name,
          slideCount: source.project.slides.length,
        },
        project: source.project,
        view: viewOf(source.project),
        assets: source.project.assets.map((asset) => asset.sha256),
        unusableAssets: [],
      },
    });
    for (const asset of source.project.assets) {
      const read = await readProjectAsset(target, asset);
      expect(read.ok && Buffer.from(read.value).equals(source.files.get(asset.sha256) ?? Buffer.alloc(0))).toBe(true);
    }
    expect(await readdir(dir)).toEqual(['set.fqproj']);
  });

  it('writes a fixed order of entries that other tools can read', async () => {
    const source = sample('full');
    await writeProjectFile(target, contentOf(source));
    expect(Object.keys(unzipSync(await readFile(target)))).toEqual([
      'meta.json',
      'thumbnail.png',
      'view.json',
      'project.json',
      ...source.project.assets.map(({ sha256: hash, ext }) => `assets/${hash}.${ext}`),
    ]);
  });

  // The zones show a time that comes from local fields; the project's own is far from now.
  it.each(['UTC', 'Asia/Kolkata', 'America/Los_Angeles'])('stores pictures and fonts, deflates JSON and dates every entry by the last change, in the zone %s', async (zone) => {
    vi.stubEnv('TZ', zone);
    try {
      const source = sample('full');
      source.project.updatedAt = '2024-02-29T23:58:46.900Z';
      expect(new Date(source.project.updatedAt).getTimezoneOffset() === 0).toBe(zone === 'UTC');
      await writeProjectFile(target, contentOf(source));
      const time = (((2024 - 1980) << 25) | (2 << 21) | (29 << 16) | (23 << 11) | (58 << 5) | (46 >> 1)) >>> 0;
      const entry = (name: string, method: number) => ({ name, method, time, localMethod: method, localTime: time });
      expect(rawEntries(await readFile(target))).toEqual([
        entry('meta.json', 8),
        entry('thumbnail.png', 0),
        entry('view.json', 8),
        entry('project.json', 8),
        ...source.project.assets.map(({ sha256: hash, ext }) => entry(`assets/${hash}.${ext}`, 0)),
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('gives the same bytes for the same input', async () => {
    await writeProjectFile(target, contentOf(sample('full')));
    await writeProjectFile(join(dir, 'again.fqproj'), contentOf(sample('full')));
    expect((await readFile(target)).equals(await readFile(join(dir, 'again.fqproj')))).toBe(true);
  });

  it.each(['1969-07-20T20:17:40Z', '9999-12-31T23:59:59Z'])('takes a project last changed at %s, outside the years of a ZIP entry', async (updatedAt) => {
    const source = sample('minimal');
    source.project.updatedAt = updatedAt;
    await writeProjectFile(target, contentOf(source));
    expect(await readProjectFile(target)).toMatchObject({ ok: true, value: { project: { updatedAt } } });
  });

  it('writes the project as it was when the save began', async () => {
    const source = sample('full');
    const before = structuredClone(source.project);
    const saving = writeProjectFile(target, contentOf(source));
    source.project.name = 'Renamed meanwhile';
    source.project.assets.length = 0;
    await saving;
    expect(await readProjectFile(target)).toMatchObject({ ok: true, value: { project: before } });
  });

  it('asks for one asset at a time', async () => {
    const source = sample('full');
    let waiting = 0;
    let most = 0;
    await writeProjectFile(target, {
      ...contentOf(source),
      assetBytes: async (hash) => {
        waiting += 1;
        most = Math.max(most, waiting);
        await new Promise((resolve) => setImmediate(resolve));
        waiting -= 1;
        return source.files.get(hash) ?? null;
      },
    });
    expect(most).toBe(1);
  });

  it('keeps the content language of the view', async () => {
    const source = sample('minimal');
    const view = { ...viewOf(source.project), locale: 'pt-BR' };
    await writeProjectFile(target, { ...contentOf(source), view });
    expect(await readProjectFile(target)).toMatchObject({ ok: true, value: { view } });
  });

  it('keeps the place of an asset that an earlier open could not read', async () => {
    const source = sample('full');
    const [lost] = source.project.assets;
    if (!lost) throw new Error('the sample needs an asset');
    source.files.delete(lost.sha256);
    expect(await writeProjectFile(target, { ...contentOf(source), unusableAssets: new Set([lost.sha256]) })).toEqual({ ok: true, value: undefined });
    expect(rawEntries(await readFile(target)).filter(({ name }) => name.includes(lost.sha256))).toEqual([]);
    const read = await readProjectFile(target);
    expect(read).toMatchObject({ ok: true, value: { project: source.project, unusableAssets: [{ sha256: lost.sha256, problem: 'missing' }] } });
    expect(read.ok && read.value.project.assets[0]?.sourcePath).toBe('/Users/sam/Shots/log.png');
  });

  it('leaves out a view state that a reader would drop', async () => {
    const source = sample('minimal');
    await writeProjectFile(target, { ...contentOf(source), view: { ...viewOf(source.project), zoom: -1 } });
    expect(await readProjectFile(target)).toMatchObject({ ok: true, value: { view: null, project: source.project } });
  });

  it('reads and writes a project with as many assets and slides as the schema allows', async () => {
    const source = sample('minimal');
    const [slide] = source.project.slides;
    if (!slide) throw new Error('the sample needs a slide');
    const id = (index: number): string => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
    source.project.slides = Array.from({ length: 200 }, (_, index) => ({ ...slide, id: id(index) }));
    for (let index = 0; index < 5000; index += 1) {
      const bytes = greyPng(index % 256, { width: 1 + (index >> 8), height: 2 });
      source.project.assets.push({ sha256: sha256(bytes), ext: 'png', kind: 'image' });
      source.files.set(sha256(bytes), bytes);
    }
    expect(await writeProjectFile(target, contentOf(source))).toEqual({ ok: true, value: undefined });
    const read = await readProjectFile(target);
    expect(read.ok && [read.value.project.slides.length, read.value.assets.length, read.value.unusableAssets]).toEqual([200, 5000, []]);
  }, 60_000);

  it('takes an asset at the size limit and refuses one a byte over it', async () => {
    const bytes = greyPng(7);
    const source: Sample = { project: { ...sample('minimal').project, assets: [{ sha256: sha256(bytes), ext: 'png', kind: 'image' }] }, files: new Map([[sha256(bytes), bytes]]) };
    const atLimit = withLimits({ assetBytes: bytes.length });
    expect(await writeProjectFile(target, contentOf(source), atLimit)).toMatchObject({ ok: true });
    expect(await readProjectFile(target, atLimit)).toMatchObject({ ok: true, value: { unusableAssets: [] } });
    const under = withLimits({ assetBytes: bytes.length - 1 });
    expect(await writeProjectFile(target, contentOf(source), under)).toEqual({ ok: false, error: { code: 'unusable-asset', sha256: sha256(bytes), problem: 'over-limit' } });
    expect(await readProjectFile(target, under)).toMatchObject({ ok: true, value: { assets: [], unusableAssets: [{ sha256: sha256(bytes), problem: 'over-limit' }] } });
  });

  describe('when it fails', () => {
    const old = 'the file saved before';
    const first = (source: Sample): string => source.project.assets[0]?.sha256 ?? '';

    beforeEach(async () => {
      await writeFile(target, old);
    });

    afterEach(async () => {
      expect(await readFile(target, 'utf8')).toBe(old);
      expect(await readdir(dir)).toEqual(['set.fqproj']);
    });

    it('refuses a project that breaks the schema', async () => {
      const source = sample('minimal');
      source.project.name = '';
      expect(await writeProjectFile(target, contentOf(source))).toMatchObject({ ok: false, error: { code: 'invalid-project', problems: [{ path: '/name' }] } });
    });

    it('refuses a number that JSON cannot hold', async () => {
      const source = sample('full');
      const [layer] = source.project.slides[0]?.layers ?? [];
      if (layer) layer.x = NaN;
      expect(await writeProjectFile(target, contentOf(source))).toMatchObject({ ok: false, error: { code: 'invalid-project', problems: [{ path: '/slides/0/layers/0/x' }] } });
    });

    it('refuses a project that contradicts itself', async () => {
      const source = sample('full');
      source.project.assets.pop();
      source.project.assets.shift();
      const problems = [{ kind: 'missing-asset', path: '/slides/0/layers/1/screenshotAsset' }];
      expect(await writeProjectFile(target, contentOf(source), withLimits({ problems: 1 }))).toEqual({ ok: false, error: { code: 'invalid-project', problems } });
    });

    it.each<[string, Partial<ProjectFileLimits>, string]>([
      ['a project', { projectBytes: 100 }, 'projectBytes'],
      ['a thumbnail', { thumbnailBytes: 10 }, 'thumbnailBytes'],
    ])('refuses %s over its limit', async (_name, limits, limit) => {
      expect(await writeProjectFile(target, contentOf(sample('full')), withLimits(limits))).toEqual({ ok: false, error: { code: 'limit', limit } });
    });

    it('refuses a thumbnail that is no PNG', async () => {
      expect(await writeProjectFile(target, { ...contentOf(sample('minimal')), thumbnail: new Uint8Array(40) })).toEqual({ ok: false, error: { code: 'invalid-thumbnail' } });
    });

    it.each<[string, () => Promise<Uint8Array<ArrayBuffer> | null>, string]>([
      ['cannot be given', () => Promise.resolve(null), 'missing'],
      ['cannot be read', () => Promise.reject(new Error('gone')), 'missing'],
      ['has other bytes than its hash says', () => Promise.resolve(greyPng(99)), 'damaged'],
    ])('names an asset that %s', async (_name, assetBytes, problem) => {
      const source = sample('full');
      expect(await writeProjectFile(target, { ...contentOf(source), assetBytes })).toEqual({ ok: false, error: { code: 'unusable-asset', sha256: first(source), problem } });
    });

    it('names an asset that is gone when only another is known to be unusable', async () => {
      const source = sample('full');
      const [gone, known] = source.project.assets;
      source.files.delete(gone?.sha256 ?? '');
      const unusableAssets = new Set([known?.sha256 ?? '']);
      expect(await writeProjectFile(target, { ...contentOf(source), unusableAssets })).toEqual({ ok: false, error: { code: 'unusable-asset', sha256: gone?.sha256, problem: 'missing' } });
    });

    it('names an asset that fails after others were written', async () => {
      const source = sample('full');
      const last = source.project.assets.at(-1)?.sha256 ?? '';
      source.files.delete(last);
      expect(await writeProjectFile(target, contentOf(source))).toEqual({ ok: false, error: { code: 'unusable-asset', sha256: last, problem: 'missing' } });
    });

    it.each(['writeFile', 'sync'] as const)('reports a disk that fails at %s', async (method) => {
      const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
      vi.mocked(open).mockImplementationOnce(async (...args): Promise<FileHandle> => {
        const handle = await actual.open(...args);
        const write = handle.writeFile.bind(handle);
        let calls = 0;
        handle[method] = async (data?: Parameters<FileHandle['writeFile']>[0]) => {
          calls += 1;
          if (method === 'sync' || calls > 3) throw systemError('ENOSPC');
          await write(data ?? '');
        };
        return handle;
      });
      expect(await writeProjectFile(target, contentOf(sample('full')))).toEqual({ ok: false, error: { code: 'unwritable', systemCode: 'ENOSPC' } });
    });

    it('reports a rename that fails', async () => {
      vi.mocked(rename).mockRejectedValueOnce(systemError('EPERM'));
      expect(await writeProjectFile(target, contentOf(sample('full')))).toEqual({ ok: false, error: { code: 'unwritable', systemCode: 'EPERM' } });
    });
  });

  it('reports a folder that does not exist', async () => {
    expect(await writeProjectFile(join(dir, 'none', 'set.fqproj'), contentOf(sample('minimal')))).toEqual({ ok: false, error: { code: 'unwritable', systemCode: 'ENOENT' } });
  });

  it('gives a summary with the thumbnail', async () => {
    const source = sample('full');
    await writeProjectFile(target, contentOf(source));
    const summary = await readProjectSummary(target);
    expect(summary).toMatchObject({ ok: true, value: { meta: { name: source.project.name, slideCount: source.project.slides.length } } });
    expect(summary.ok && summary.value.thumbnail && Buffer.from(summary.value.thumbnail).equals(thumbnail)).toBe(true);
  });

  it('keeps the source of an asset as it is given', async () => {
    const source = sample('full');
    await writeProjectFile(target, contentOf(source));
    const written = JSON.parse(Buffer.from(unzipSync(await readFile(target))['project.json'] ?? []).toString()) as Project;
    expect(written.assets[0]).toMatchObject({ sourcePath: '/Users/sam/Shots/log.png', sourceMtime: 1772442000000 });
  });
});
