// Where the installed app keeps the library. The answer is remembered outside of it, in the user's profile.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface Ask {
  /** Shows a message with buttons and answers with the rank of the one clicked. */
  choose: (question: { message: string; detail: string; buttons: string[] }) => Promise<number>;
  folder: () => Promise<string | null>;
}

const isLibrary = (folder: string) => existsSync(join(folder, 'memories.db'));

/** The folder itself when it is a library or is empty, otherwise a folder of our own inside it. */
export function libraryIn(folder: string) {
  if (isLibrary(folder) || !existsSync(folder) || readdirSync(folder).length === 0) return folder;
  return join(folder, 'SnapSaver');
}

/** Free space in "Go", or null when the system does not tell. */
export function freeSpace(folder: string): string | null {
  let existing = folder;
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  try {
    const { bavail, bsize } = statfsSync(existing);
    return `${Math.floor((bavail * bsize) / 1e9).toLocaleString('fr-FR')} Go`;
  } catch {
    return null;
  }
}

function canWrite(folder: string) {
  try {
    mkdirSync(folder, { recursive: true });
    const probe = join(folder, '.test');
    writeFileSync(probe, '');
    rmSync(probe);
    return true;
  } catch {
    return false;
  }
}

function remembered(config: string): string | null {
  try {
    const { library } = JSON.parse(readFileSync(config, 'utf8')) as { library?: unknown };
    return typeof library === 'string' ? library : null;
  } catch {
    return null; // first launch
  }
}

function remember(config: string, library: string) {
  mkdirSync(dirname(config), { recursive: true });
  writeFileSync(`${config}.tmp`, JSON.stringify({ library }));
  renameSync(`${config}.tmp`, config);
}

/** The library to open, asked on first launch. Null when the user prefers to quit. */
export async function findLibrary(config: string, suggested: string, ask: Ask): Promise<string | null> {
  const known = remembered(config);
  // A library that vanished is often on a drive that is not plugged in: never replace it with an empty one silently.
  while (known && !isLibrary(known)) {
    const answer = await ask.choose({
      message: 'Tes photos et vidéos sont introuvables',
      detail: `Elles étaient rangées ici :\n${known}\n\nSi ce dossier est sur un disque externe, branche-le puis réessaie.`,
      buttons: ['Réessayer', 'Choisir un autre dossier', 'Quitter'],
    });
    if (answer === 2) return null;
    if (answer === 1) break;
  }
  if (known && isLibrary(known)) return known;

  let library = libraryIn(suggested);
  let problem = '';
  for (;;) {
    const free = freeSpace(library);
    const answer = await ask.choose({
      message: isLibrary(library) ? 'Des photos et vidéos sont déjà rangées ici' : 'Où ranger tes photos et vidéos ?',
      detail: `${problem}${library}${free ? `\nPlace libre : ${free}` : ''}\n\nPrévois au moins autant de place que la taille de tes zips Snapchat. `
        + 'Évite un dossier synchronisé avec un cloud, comme OneDrive ou iCloud.',
      buttons: ['Utiliser ce dossier', 'Choisir un autre dossier', 'Quitter'],
    });
    if (answer === 2) return null;
    if (answer === 1) {
      const folder = await ask.folder();
      if (folder) library = libraryIn(folder);
      problem = '';
    } else if (canWrite(library)) {
      remember(config, library);
      return library;
    } else {
      problem = 'Impossible d’enregistrer dans ce dossier. Choisis-en un autre.\n\n';
    }
  }
}
