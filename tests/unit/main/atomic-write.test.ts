import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeFileAtomic } from '../../../src/main/atomic-write';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, rename: vi.fn(actual.rename), rm: vi.fn(actual.rm) };
});

describe('writeFileAtomic', () => {
  let dir: string;
  let target: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'framequilt-atomic-'));
    target = join(dir, 'settings.json');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('replaces the target with the new content', async () => {
    await writeFile(target, 'old');
    await writeFileAtomic(target, 'new');
    expect(await readFile(target, 'utf8')).toBe('new');
    expect(await readdir(dir)).toEqual(['settings.json']);
  });

  it('writes a file whose name is near the longest a file system takes', async () => {
    const long = join(dir, `${'n'.repeat(240)}.json`);
    await writeFileAtomic(long, 'new');
    expect(await readFile(long, 'utf8')).toBe('new');
  });

  it('keeps the old content and leaves no temp file when the write fails', async () => {
    await writeFile(target, 'old');
    vi.mocked(rename).mockRejectedValueOnce(new Error('disk full'));
    await expect(writeFileAtomic(target, 'new')).rejects.toThrow('disk full');
    expect(await readFile(target, 'utf8')).toBe('old');
    expect(await readdir(dir)).toEqual(['settings.json']);
  });

  it('reports why the write failed when the temp file cannot be removed either', async () => {
    vi.mocked(rename).mockRejectedValueOnce(new Error('disk full'));
    vi.mocked(rm).mockRejectedValueOnce(new Error('busy'));
    await expect(writeFileAtomic(target, 'new')).rejects.toThrow('disk full');
  });

  // Windows lets only some users make a link to a file.
  it.skipIf(process.platform === 'win32').each([true, false])('writes to the file a link points at, and keeps the link (file there: %s)', async (there) => {
    await mkdir(join(dir, 'real'));
    const real = join(dir, 'real', 'settings.json');
    if (there) await writeFile(real, 'old');
    await symlink(join('real', 'settings.json'), join(dir, 'between'));
    await symlink('between', target);
    await writeFileAtomic(target, 'new');
    expect([(await lstat(target)).isSymbolicLink(), (await lstat(join(dir, 'between'))).isSymbolicLink()]).toEqual([true, true]);
    expect(await readFile(real, 'utf8')).toBe('new');
    expect(await readdir(join(dir, 'real'))).toEqual(['settings.json']);
  });

  // No part of this path exists for the system, so only the link's own text leads back to it.
  it.skipIf(process.platform === 'win32')('refuses a link that leads back to itself through a folder that is not there', async () => {
    await symlink('none/../settings.json', target);
    await expect(writeFileAtomic(target, 'new')).rejects.toMatchObject({ code: 'ELOOP' });
    expect(await readdir(dir)).toEqual(['settings.json']);
  });

  // Windows has no such modes. 0666 would lose bits to the usual mask of a new file.
  it.skipIf(process.platform === 'win32').each([0o600, 0o666])('keeps the permissions of the file it replaces (%i)', async (mode) => {
    await writeFile(target, 'old');
    await chmod(target, mode);
    await writeFileAtomic(target, 'new');
    expect((await stat(target)).mode & 0o777).toBe(mode);
  });
});
