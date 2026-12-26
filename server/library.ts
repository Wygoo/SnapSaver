// Les dossiers de la bibliothèque.
import { mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

export function openLibrary(root: string) {
  const dirs = {
    root,
    medias: join(root, 'medias'),
    calques: join(root, 'calques'),
    miniatures: join(root, 'miniatures'),
    /** Fichiers en cours d'écriture : peut être vidé à tout moment. */
    temp: join(root, 'temp'),
  };
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
  return { ...dirs, database: join(root, 'memories.db') };
}
export type Library = ReturnType<typeof openLibrary>;

export async function clearTemp(library: Library) {
  await rm(library.temp, { recursive: true, force: true });
  mkdirSync(library.temp, { recursive: true });
}
