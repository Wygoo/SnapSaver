// Les dossiers de la bibliothèque.
import { mkdirSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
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
  // Après une fermeture brutale, FFmpeg peut encore tenir un fichier : il sera effacé la fois suivante.
  const names = await readdir(library.temp);
  await Promise.all(names.map((name) => rm(join(library.temp, name), { recursive: true, force: true }).catch(() => {})));
}
