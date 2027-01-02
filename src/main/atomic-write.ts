import { randomUUID } from 'node:crypto';
import { open, readlink, realpath, rename, rm, stat, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

// The name is cut so that the temp name stays within the 255 bytes a file system allows, at three bytes a character.
const tempName = (target: string): string => join(dirname(target), `${basename(target).slice(0, 60)}.${randomUUID()}.tmp`);

// A rename would replace a link itself, so the file it leads to is the one to replace, also when that is not there yet.
// The system sees no loop in a link that leads back to itself through a missing folder, so the steps are counted, up to its usual 40.
const followLinks = async (target: string, steps = 40): Promise<string> => {
  const link = await readlink(target).catch(() => null);
  if (link === null) return target;
  if (steps === 0) throw Object.assign(new Error('Too many links'), { code: 'ELOOP' });
  try {
    return await realpath(target);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    return followLinks(resolve(await realpath(dirname(target)), link), steps - 1);
  }
};

/** Replaces `target`, or the file it links to, by what `write` puts into the handle, and keeps its permissions; when anything fails, the
 * old file stays as it was. */
export const replaceFileAtomic = async (target: string, write: (handle: FileHandle) => Promise<void>): Promise<void> => {
  const file = await followLinks(target);
  const mode = await stat(file).then(
    (old) => old.mode & 0o777,
    () => undefined,
  );
  // The temp file shares the target's directory so the rename stays on one filesystem and is atomic.
  const temp = tempName(file);
  try {
    const handle = await open(temp, 'wx', mode);
    try {
      // The system takes its mask off the mode given at open. Some network and removable drives have no modes to set.
      if (mode !== undefined) await handle.chmod(mode).catch(() => undefined);
      await write(handle);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
};

export const writeFileAtomic = (target: string, data: string): Promise<void> => replaceFileAtomic(target, (handle) => handle.writeFile(data, 'utf8'));
