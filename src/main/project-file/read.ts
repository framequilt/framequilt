// Made to run outside the main process: a hostile file can still take many seconds and gigabytes, which only ending its process bounds.
// So nothing that this file imports may import Electron.
import { open, stat } from 'node:fs/promises';
import type { Asset, AssetHash, Project } from '../../shared/model/types';
import { assetProblem, isThumbnail, parseMeta, parseOrigin, parseProject, parseView, projectFacts } from './check';
import { assetEntryName, entryNames, projectFileRules, Refusal, settle, type AssetProblem, type FileResult, type ProjectFileRules, type ProjectMeta, type ViewState } from './format';
import { openArchive, type Archive } from './zip';

export type ProjectSummary = { meta: ProjectMeta; thumbnail: Uint8Array<ArrayBuffer> | null };

export type OpenedProject = {
  /** Taken from the project, apart from the container version and the app version, which is null when the file gives no valid one. */
  meta: Omit<ProjectMeta, 'appVersion'> & { appVersion: string | null };
  project: Project;
  view: ViewState | null;
  /** The listed assets that can be read, in the project's order. */
  assets: AssetHash[];
  /** The listed assets that cannot; the rest of the project is whole. */
  unusableAssets: { sha256: AssetHash; problem: AssetProblem }[];
};

const withArchive = <T>(path: string, rules: ProjectFileRules, run: (archive: Archive) => Promise<T>): Promise<FileResult<T>> =>
  settle(async () => {
    // Opening a pipe would wait for its other end.
    if (!(await stat(path)).isFile()) throw new Refusal({ code: 'not-a-zip' });
    const handle = await open(path, 'r');
    try {
      return await run(await openArchive(handle, rules.limits));
    } finally {
      await handle.close();
    }
  }, 'unreadable');

// For entries that a project can do without.
const orNull = async <T>(run: () => Promise<T>): Promise<T | null> => {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Refusal) return null;
    throw error;
  }
};

const readAsset = async (archive: Archive, asset: Pick<Asset, 'sha256' | 'ext'>, rules: ProjectFileRules): Promise<Uint8Array<ArrayBuffer> | AssetProblem> => {
  const name = assetEntryName(asset);
  const entry = archive.entry(name);
  if (!entry) return 'missing';
  if (entry.bytes > rules.limits.assetBytes) return 'over-limit';
  const bytes = await orNull(() => archive.read(name, 'assetBytes'));
  return bytes ? ((await assetProblem(asset, bytes, rules.limits)) ?? bytes) : 'damaged';
};

/** What a list of projects shows; reads neither the project nor its assets. A thumbnail that is missing or broken is null. */
export const readProjectSummary = (path: string, rules = projectFileRules): Promise<FileResult<ProjectSummary>> =>
  withArchive(path, rules, async (archive) => {
    const meta = parseMeta(await archive.read(entryNames.meta, 'metaBytes'), rules);
    const thumbnail = await orNull(() => archive.read(entryNames.thumbnail, 'thumbnailBytes'));
    return { meta, thumbnail: thumbnail && isThumbnail(thumbnail) ? thumbnail : null };
  });

/** Checks every asset, one in memory at a time, so it reads the whole file once. */
export const readProjectFile = (path: string, rules = projectFileRules): Promise<FileResult<OpenedProject>> =>
  withArchive(path, rules, async (archive) => {
    const origin = parseOrigin(await archive.read(entryNames.meta, 'metaBytes'), rules);
    const project = parseProject(await archive.read(entryNames.project, 'projectBytes'), rules);
    const view = await orNull(async () => parseView(await archive.read(entryNames.view, 'viewBytes')));
    const opened: OpenedProject = { meta: { ...origin, ...projectFacts(project) }, project, view, assets: [], unusableAssets: [] };
    let inflated = 0;
    for (const asset of project.assets) {
      const entry = archive.entry(assetEntryName(asset));
      if (entry?.deflated) inflated += entry.bytes;
      const result = inflated > rules.limits.inflatedAssetBytes && entry?.deflated ? 'over-limit' : await readAsset(archive, asset, rules);
      if (typeof result === 'string') opened.unusableAssets.push({ sha256: asset.sha256, problem: result });
      else opened.assets.push(asset.sha256);
    }
    return opened;
  });

export const readProjectAsset = (path: string, asset: Pick<Asset, 'sha256' | 'ext'>, rules = projectFileRules): Promise<FileResult<Uint8Array<ArrayBuffer>>> =>
  withArchive(path, rules, async (archive) => {
    const result = await readAsset(archive, asset, rules);
    if (typeof result === 'string') throw new Refusal({ code: 'unusable-asset', sha256: asset.sha256, problem: result });
    return result;
  });
