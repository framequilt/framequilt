import type { FileHandle } from 'node:fs/promises';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import type { AssetHash, Project } from '../../shared/model/types';
import { replaceFileAtomic } from '../atomic-write';
import { assetProblem, isThumbnail, parseMeta, parseProject, parseView, projectFacts } from './check';
import { assetEntryName, containerVersion, entryNames, projectFileRules, Refusal, settle, type FileResult, type ProjectFileRules, type ProjectMeta, type ViewState } from './format';

export type ProjectFileContent = {
  project: Project;
  view: ViewState | null;
  /** A PNG. */
  thumbnail: Uint8Array<ArrayBuffer>;
  appVersion: string;
  /** Asked for one asset at a time; null when there is none. The bytes must not change until the next call. */
  assetBytes: (hash: AssetHash) => Promise<Uint8Array<ArrayBuffer> | null>;
  /** Assets that the open reported as unusable: they stay in the project but get no entry, so the next open reports them as missing. */
  unusableAssets?: ReadonlySet<AssetHash>;
};

// Fixed, so the same project always gives the same bytes.
const deflateLevel = 6;
const chunkBytes = 1024 * 1024;

const encode = (value: unknown): Uint8Array<ArrayBuffer> => {
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch {
    // The engine throws when the text would be longer than it can hold.
    throw new Refusal({ code: 'limit', limit: 'projectBytes' });
  }
  return new TextEncoder().encode(text);
};

// fflate takes only local fields, so these get the UTC ones: equal bytes in every zone, unless the local clock skipped that hour or day.
// It throws on years outside 1980 to 2099; a project from such a year gets 1980-01-01.
const entryTime = (updatedAt: string): Date => {
  const time = new Date(updatedAt);
  const year = time.getUTCFullYear();
  return year >= 1980 && year <= 2099
    ? new Date(year, time.getUTCMonth(), time.getUTCDate(), time.getUTCHours(), time.getUTCMinutes(), time.getUTCSeconds())
    : new Date(1980, 0, 1);
};

const given = async (ask: () => Promise<Uint8Array<ArrayBuffer> | null>): Promise<Uint8Array<ArrayBuffer> | null> => {
  try {
    return await ask();
  } catch {
    return null;
  }
};

const createZipWriter = (handle: FileHandle, mtime: Date) => {
  let made: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    made.push(chunk);
  });
  const flush = async (): Promise<void> => {
    const chunks = made;
    made = [];
    for (const chunk of chunks) await handle.writeFile(chunk);
  };
  return {
    // In pieces, so the checksum and the compression of a large entry leave the thread free in between.
    add: async (entry: ZipPassThrough | ZipDeflate, bytes: Uint8Array): Promise<void> => {
      entry.mtime = mtime;
      zip.add(entry);
      for (let at = 0; at === 0 || at < bytes.length; at += chunkBytes) {
        entry.push(bytes.subarray(at, at + chunkBytes), at + chunkBytes >= bytes.length);
        await flush();
      }
    },
    end: async (): Promise<void> => {
      zip.end();
      await flush();
    },
  };
};

/** Replaces `target` in one step; after any failure it is as it was. Refuses a project that would not read back
 * whole, `unusableAssets` aside, and leaves out a view state that a reader would drop. */
export const writeProjectFile = (target: string, content: ProjectFileContent, rules: ProjectFileRules = projectFileRules): Promise<FileResult<void>> =>
  settle(async () => {
    const { limits } = rules;
    // All of this runs before the first wait, so the caller may go on editing the project.
    const projectJson = encode(content.project);
    if (projectJson.length > limits.projectBytes) throw new Refusal({ code: 'limit', limit: 'projectBytes' });
    const project = parseProject(projectJson, rules);
    const meta: ProjectMeta = { containerVersion, appVersion: content.appVersion, ...projectFacts(project) };
    const metaJson = encode(meta);
    parseMeta(metaJson, rules);
    const viewJson = content.view && encode(content.view);
    const { thumbnail, assetBytes } = content;
    const unusable = new Set(content.unusableAssets);
    if (thumbnail.length > limits.thumbnailBytes) throw new Refusal({ code: 'limit', limit: 'thumbnailBytes' });
    if (!isThumbnail(thumbnail)) throw new Refusal({ code: 'invalid-thumbnail' });

    await replaceFileAtomic(target, async (handle) => {
      const zip = createZipWriter(handle, entryTime(project.updatedAt));
      const deflated = (entry: string): ZipDeflate => new ZipDeflate(entry, { level: deflateLevel });
      await zip.add(deflated(entryNames.meta), metaJson);
      await zip.add(new ZipPassThrough(entryNames.thumbnail), thumbnail);
      if (viewJson && viewJson.length <= limits.viewBytes && parseView(viewJson)) await zip.add(deflated(entryNames.view), viewJson);
      await zip.add(deflated(entryNames.project), projectJson);
      for (const asset of project.assets) {
        if (unusable.has(asset.sha256)) continue;
        const bytes = await given(() => assetBytes(asset.sha256));
        const problem = bytes ? await assetProblem(asset, bytes, limits) : 'missing';
        if (!bytes || problem) throw new Refusal({ code: 'unusable-asset', sha256: asset.sha256, problem: problem ?? 'missing' });
        await zip.add(new ZipPassThrough(assetEntryName(asset)), bytes);
      }
      await zip.end();
    });
  }, 'unwritable');
