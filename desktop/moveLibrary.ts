// Moves a library that nobody has open. The database always goes last: a folder without it is not a library yet,
// so that an interrupted move is never mistaken for a finished one.
import { copyFile, mkdir, readdir, rename, rm, rmdir, stat, statfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { openDb } from '../server/db.ts';
import { UserError } from '../server/errors.ts';
import { lockLibrary, openLibrary } from '../server/library.ts';

const DATABASE = 'memories.db';
/** What belongs to the library, besides the database. The folder may hold other files of the user: they stay where they are. */
const isOurs = (name: string) => ['media', 'overlays', 'thumbs'].includes(name) || /^memories\.db\.v\d+\.bak$/.test(name);

const sizeOf = (file: string) => stat(file).then((s) => s.size, () => -1);

/** `onProgress` gets a percentage, and is only called when files must be copied. `copied`: the old folder still has everything. `alwaysCopy` is for the tests. */
export async function moveLibrary(from: string, to: string, onProgress: (percent: number) => void, alwaysCopy = false): Promise<{ copied: boolean }> {
  let copied = true;
  const unlock = lockLibrary(openLibrary(from));
  try {
    openDb(join(from, DATABASE)).close(); // brings the last changes back into the main file
    await mkdir(to, { recursive: true });
    const entries = (await readdir(from)).filter((name) => isOurs(name));
    copied = alwaysCopy || (await stat(from)).dev !== (await stat(to)).dev;
    if (copied) await copyAll(entries, from, to, onProgress);
    else await renameAll([...entries, DATABASE], from, to);
  } finally {
    unlock();
  }
  if (!copied) {
    // Only what the app can make again is left. A folder that holds anything else stays.
    await rm(join(from, 'temp'), { recursive: true, force: true }).catch(() => {});
    for (const name of ['lock.db', 'lock.db-journal']) await rm(join(from, name), { force: true }).catch(() => {});
    await rmdir(from).catch(() => {});
  }
  return { copied };
}

/** All or nothing: what was already moved comes back when something fails. */
async function renameAll(names: string[], from: string, to: string) {
  const moved: string[] = [];
  try {
    for (const name of names) {
      // openLibrary() makes empty folders again after a crash: they must not hide those already moved.
      if ((await sizeOf(join(to, name))) >= 0 && await isEmptyFolder(join(from, name))) continue;
      await rename(join(from, name), join(to, name));
      moved.push(name);
    }
  } catch (error) {
    for (const name of moved.reverse()) await rename(join(to, name), join(from, name));
    throw error;
  }
}
const isEmptyFolder = (path: string) => readdir(path).then((names) => names.length === 0, () => false);

async function copyAll(entries: string[], from: string, to: string, onProgress: (percent: number) => void) {
  const files: { name: string; size: number }[] = [];
  let missing = 0;
  for (const entry of entries) {
    const inside = await readdir(join(from, entry), { recursive: true }).catch(() => null);
    for (const name of inside ? inside.map((file) => join(entry, file)) : [entry]) {
      const info = await stat(join(from, name));
      if (info.isDirectory()) continue;
      files.push({ name, size: info.size });
      if ((await sizeOf(join(to, name))) !== info.size) missing += info.size;
    }
  }
  files.push({ name: DATABASE, size: await sizeOf(join(from, DATABASE)) });
  const { bavail, bsize } = await statfs(to);
  if (missing > bavail * bsize) throw new UserError('Il n’y a pas assez de place dans le nouveau dossier.');

  const total = files.reduce((sum, file) => sum + file.size, 0) || 1;
  let done = 0;
  onProgress(0);
  for (const { name, size } of files) {
    const target = join(to, name);
    // Written under another name first: a file with its final name is complete.
    if (name === DATABASE || (await sizeOf(target)) !== size) {
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(from, name), `${target}.part`);
      if ((await sizeOf(`${target}.part`)) !== size) throw new Error(`Incomplete copy: ${name}`);
      await rename(`${target}.part`, target);
    }
    done += size;
    onProgress(Math.floor((done / total) * 100));
  }
}
