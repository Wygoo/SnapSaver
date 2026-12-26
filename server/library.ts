// The library folders.
import { mkdirSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db } from './db.ts';

export function openLibrary(root: string) {
  const dirs = {
    root,
    media: join(root, 'media'),
    overlays: join(root, 'overlays'),
    thumbs: join(root, 'thumbs'),
    /** Files being written: can be emptied at any time. */
    temp: join(root, 'temp'),
  };
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
  return { ...dirs, database: join(root, 'memories.db') };
}
export type Library = ReturnType<typeof openLibrary>;

/** Removes files recorded for cleanup. A file still open stays recorded, for the next time. */
export async function removeFiles(files: string[], db: Db, library: Library) {
  for (const file of files) {
    const removed = await rm(join(library.root, file), { force: true, maxRetries: 3, retryDelay: 200 }).then(() => true, () => false);
    if (removed) db.cleanupDone(file);
  }
}

export async function clearTemp(library: Library) {
  // After a hard kill, FFmpeg may still hold a file: it will be removed next time.
  const names = await readdir(library.temp);
  await Promise.all(names.map((name) => rm(join(library.temp, name), { recursive: true, force: true }).catch(() => {})));
}
