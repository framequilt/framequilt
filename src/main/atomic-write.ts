import { randomUUID } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';

// The temp file shares the target's directory so the rename stays on one filesystem and is atomic.
export const writeFileAtomic = async (target: string, data: string): Promise<void> => {
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, 'wx');
    try {
      await handle.writeFile(data, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
};
