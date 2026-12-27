// The library folders.
import { mkdirSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Db } from './db.ts';
import { UserError } from './errors.ts';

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

/**
 * Two apps on the same library would delete each other's files. SQLite holds the lock, so that
 * the system releases it even after a crash. Returns the function that releases it.
 */
export function lockLibrary(library: Library) {
  const lock = new DatabaseSync(join(library.root, 'lock.db'));
  try {
    lock.exec('BEGIN EXCLUSIVE');
  } catch {
    lock.close();
    throw new UserError('Cette bibliothèque est déjà ouverte dans une autre fenêtre de l’application. Ferme-la d’abord.');
  }
  return () => lock.close();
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
