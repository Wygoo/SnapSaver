// Where the installed app keeps the library. The answer is remembered outside of it, in the user's profile.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { openDb } from '../server/db.ts';
import { UserError } from '../server/errors.ts';

export interface Ask {
  /** Shows a message with buttons and answers with the rank of the one clicked. */
  choose: (question: { message: string; detail: string; buttons: string[] }) => Promise<number>;
  folder: () => Promise<string | null>;
}

export const isLibrary = (folder: string) => existsSync(join(folder, 'memories.db'));

/**
 * The chosen folder is used as it is, even when it holds other files: the user decides. But the app writes in folders
 * with these names, and empties `temp`: it must never take over those of someone else. Returns what to tell the user.
 */
export function conflict(folder: string): string | null {
  if (isLibrary(folder)) return null;
  const taken = ['media', 'overlays', 'thumbs', 'temp'].find((name) => existsSync(join(folder, name)));
  return taken ? `Ce dossier contient déjà un dossier « ${taken} », que l’application risquerait de modifier. Choisis un autre dossier, ou crées-en un nouveau.` : null;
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

/** `moveTo`: where the library must be moved before it is opened. It stays written down until that is done. */
export interface Config { library: string | null; moveTo: string | null }

export function readConfig(config: string): Config {
  try {
    const { library, moveTo } = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
    return { library: typeof library === 'string' ? library : null, moveTo: typeof moveTo === 'string' ? moveTo : null };
  } catch {
    return { library: null, moveTo: null }; // first launch
  }
}

export function saveConfig(config: string, library: string, moveTo?: string) {
  mkdirSync(dirname(config), { recursive: true });
  writeFileSync(`${config}.tmp`, JSON.stringify({ library, moveTo }));
  renameSync(`${config}.tmp`, config);
}

/** Asks for another folder, from the settings. True when the app must start again to use it. */
export async function changeLibrary(config: string, current: string, ask: Ask): Promise<boolean> {
  const library = await ask.folder();
  if (!library) return false;
  const inside = relative(current, library);
  if (!inside) throw new UserError('Ta bibliothèque est déjà dans ce dossier.');
  if (!inside.startsWith('..') && !isAbsolute(inside)) throw new UserError('Ce dossier est à l’intérieur de ta bibliothèque actuelle. Choisis-en un autre.');
  const problem = conflict(library);
  if (problem) throw new UserError(problem);

  if (isLibrary(library)) {
    const answer = await ask.choose({
      message: 'Ouvrir la bibliothèque de ce dossier ?',
      detail: `Des photos et vidéos sont déjà rangées ici :\n${library}\n\nCelles de ta bibliothèque actuelle restent ici :\n${current}`,
      buttons: ['Ouvrir', 'Annuler'],
    });
    if (answer !== 0) return false;
    saveConfig(config, library);
    return true;
  }
  const free = freeSpace(library);
  const answer = await ask.choose({
    message: 'Que mettre dans ce nouveau dossier ?',
    detail: `${library}${free ? `\nPlace libre : ${free}` : ''}\n\nTa bibliothèque actuelle est ici :\n${current}`,
    buttons: ['Y mettre mes photos et vidéos', 'Commencer une bibliothèque vide', 'Annuler'],
  });
  if (answer === 2) return false;
  if (!canWrite(library)) throw new UserError('Impossible d’enregistrer dans ce dossier. Choisis-en un autre.');
  if (answer === 0) saveConfig(config, current, library);
  else {
    // The database is what makes a folder a library: without it, the app would believe that the library vanished.
    openDb(join(library, 'memories.db')).close();
    saveConfig(config, library);
  }
  return true;
}

/** The library to open, asked on first launch. Null when the user prefers to quit. */
export async function findLibrary(config: string, suggested: string, ask: Ask): Promise<string | null> {
  const known = readConfig(config).library;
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

  let library = suggested;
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
      if (folder) library = folder;
      problem = '';
    } else if (conflict(library)) {
      problem = `${conflict(library)}\n\n`;
    } else if (canWrite(library)) {
      saveConfig(config, library);
      return library;
    } else {
      problem = 'Impossible d’enregistrer dans ce dossier. Choisis-en un autre.\n\n';
    }
  }
}
