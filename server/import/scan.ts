// Reads the directory of every zip, without extracting anything, and pairs each media with its overlay.
// A folder extracted from a zip is read the same way.
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Readable } from 'node:stream';
import * as yauzl from 'yauzl';
import type { HistoryRow, Source } from '../db.ts';
import { UserError, userMessage } from '../errors.ts';
import { checksum, folderFiles, listFolders, MEDIA, originalTimes, type Origin } from './folders.ts';

export interface ZipPart {
  /** Its name in the zip. */
  name: string;
  size: number;
  /** Null for an extracted file until it has been read. */
  crc: number | null;
  /** In UTC. Null for an extracted file until all of them can be compared. */
  time: string | null;
  from: { zip: string; entry: yauzl.Entry } | { file: string; modified: Date };
}
export interface ScannedMemory extends Source { main: ZipPart; overlay: ZipPart | null }
export interface Scan {
  memories: ScannedMemory[];
  /** One list per export: two exports may contain the same rows. */
  histories: HistoryRow[][];
  /** Files of the memories/ folder that the app cannot pair. */
  unknown: string[];
  open(part: ZipPart): Promise<Readable>;
  close(): void;
}

const HISTORY = /^json\/memories_history\.json$/;

export async function listZips(folder: string): Promise<Origin[]> {
  const names = await readdir(folder);
  const zips = names.filter((n) => n.toLowerCase().endsWith('.zip')).sort().map((name) => ({ path: join(folder, name), name, folder: false }));
  // An extracted folder next to its own zip would only show the same media twice.
  const zipped = new Set(zips.map((zip) => zip.name.slice(0, -4).toLowerCase()));
  const folders = await listFolders(folder);
  return [...zips, ...folders.filter(({ name }) => !name.split('/').some((part) => zipped.has(part.toLowerCase())))];
}

/** "mydata~123-4.zip" and "mydata~123.zip" come from the same export, and so do the folders extracted from them. */
const exportName = (path: string) => basename(path).replace(/\.zip$/i, '').replace(/-\d+$/, '');

/** The zip DOS time, rounded to 2 s. Snapchat writes it in UTC, so the PC time zone is never involved. */
export function dosTime(date: number, time: number) {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${(date >> 9) + 1980}-${two((date >> 5) & 15)}-${two(date & 31)}T` +
    `${two(time >> 11)}:${two((time >> 5) & 63)}:${two((time & 31) * 2)}Z`;
}

export function parseHistory(text: string): HistoryRow[] {
  const list = (JSON.parse(text) as { 'Saved Media'?: Record<string, string>[] })['Saved Media'] ?? [];
  return list.flatMap((item): HistoryRow[] => {
    const date = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) UTC$/.exec(item['Date'] ?? '');
    if (!date) return [];
    const gps = /(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\s*$/.exec(item['Location'] ?? '');
    const [lat, lon] = gps ? [Number(gps[1]), Number(gps[2])] : [0, 0];
    const known = lat !== 0 || lon !== 0;
    return [{
      takenAt: `${date[1]}T${date[2]}Z`,
      kind: item['Media Type'] === 'Video' ? 'video' : 'photo',
      lat: known ? lat : null,
      lon: known ? lon : null,
    }];
  });
}

/** Reads one file of a zip without keeping the zip open: Windows would prevent the user from moving it. */
export async function openPart({ from }: ZipPart): Promise<Readable> {
  if ('file' in from) return createReadStream(from.file);
  const { zip, entry } = from;
  const file = await openZip(zip);
  try {
    return await new Promise<Readable>((resolve, reject) =>
      file.openReadStream(entry, (error, stream) => (error ? reject(error) : resolve(stream))));
  } finally {
    file.close(); // takes effect once the stream is over
  }
}

async function readAll(stream: Readable) {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

interface ZipDirectory {
  /** Null for a folder. */
  file: yauzl.ZipFile | null;
  media: { date: string; uuid: string; role: 'main' | 'overlay'; part: ZipPart }[];
  history: ZipPart | null;
  unknown: string[];
}

const openZip = (zip: string) => new Promise<yauzl.ZipFile>((resolve, reject) =>
  yauzl.open(zip, { lazyEntries: true, autoClose: false }, (error, file) => (error ? reject(error) : resolve(file))));

function sort(directory: ZipDirectory, part: ZipPart) {
  const match = MEDIA.exec(part.name);
  if (match) {
    const [, date, uuid, role] = match as unknown as [string, string, string, string];
    directory.media.push({ date, uuid: uuid.toLowerCase(), role: role.toLowerCase() as 'main' | 'overlay', part });
  } else if (HISTORY.test(part.name)) directory.history = part;
  else if (/^memories\/.+/.test(part.name) && !/\.html$|\/$/.test(part.name)) directory.unknown.push(part.name);
}

async function readFolder(folder: string): Promise<ZipDirectory> {
  const directory: ZipDirectory = { file: null, media: [], history: null, unknown: [] };
  const parts = await Promise.all((await folderFiles(folder)).map(async ({ name, path }): Promise<ZipPart> => {
    const { size, mtime } = await stat(path);
    return { name, size, crc: null, time: null, from: { file: path, modified: mtime } };
  }));
  for (const part of parts) sort(directory, part);
  return directory;
}

/** Lists what a zip contains without extracting anything. The caller closes the file. */
async function readDirectory(origin: Origin): Promise<ZipDirectory> {
  if (origin.folder) return readFolder(origin.path);
  const zip = origin.path;
  const file = await openZip(zip);
  const directory: ZipDirectory = { file, media: [], history: null, unknown: [] };
  try {
    await new Promise<void>((resolve, reject) => {
      file.on('error', reject);
      file.on('end', resolve);
      file.on('entry', (entry: yauzl.Entry) => {
        sort(directory, {
          name: entry.fileName, size: entry.uncompressedSize, crc: entry.crc32,
          time: dosTime(entry.lastModFileDate, entry.lastModFileTime), from: { zip, entry },
        });
        file.readEntry();
      });
      file.readEntry();
    });
  } catch (error) {
    file.close();
    throw error;
  }
  return directory;
}

export interface ZipSummary {
  name: string;
  /** Extracted from a zip by the user. */
  folder: boolean;
  /** 'other' is not a memories export. */
  state: 'readable' | 'other' | 'damaged';
  media: number;
  /** Media of this zip that were never imported. */
  added: number;
}

/** Compares a zip with the registry, whatever its name: a renamed copy is still recognised. */
export async function summarizeZip(origin: Origin, isKnown: (part: ZipPartIdentity) => boolean): Promise<ZipSummary> {
  const { name, folder } = origin;
  try {
    const { file, media, history } = await readDirectory(origin);
    file?.close();
    const all = new Set<string>();
    const added = new Set<string>();
    for (const { date, uuid, role, part } of media) {
      const key = `${date}_${uuid}`;
      all.add(key);
      if (!isKnown({ date, uuid, role, size: part.size, crc: part.crc })) added.add(key);
    }
    return { name, folder, state: media.length || history ? 'readable' : 'other', media: all.size, added: added.size };
  } catch {
    return { name, folder, state: 'damaged', media: 0, added: 0 };
  }
}

export interface ZipPartIdentity { date: string; uuid: string; role: 'main' | 'overlay'; size: number; crc: number | null }
const partKey = (p: ZipPartIdentity) => `${p.date}/${p.uuid}/${p.role}/${p.size}/${p.crc}`;

/**
 * Recognises the parts already imported. The media and its overlay count separately: they may come from two zips.
 * An extracted file is recognised without its CRC, as reading them all would make the list slow. The analysis does read them.
 */
export function knownParts(registry: Source[]) {
  const keys = new Set<string>();
  const add = (part: ZipPartIdentity) => keys.add(partKey(part)).add(partKey({ ...part, crc: null }));
  for (const { date, uuid, mainSize, mainCrc, overlaySize, overlayCrc } of registry) {
    add({ date, uuid, role: 'main', size: mainSize, crc: mainCrc });
    if (overlaySize !== null && overlayCrc !== null) add({ date, uuid, role: 'overlay', size: overlaySize, crc: overlayCrc });
  }
  return (part: ZipPartIdentity) => keys.has(partKey(part));
}

type Group = { date: string; uuid: string; main?: ZipPart; overlay?: ZipPart };

/** Folders may have been renamed, which hides that they come from the same export: a lone overlay joins the media of the same name. */
function joinOverlays(groups: Map<string, Group>) {
  const bare = new Map([...groups.values()].filter((g) => g.main && !g.overlay).map((g) => [`${g.date}_${g.uuid}`, g]));
  for (const [key, { date, uuid, main, overlay }] of groups) {
    const media = main ? undefined : bare.get(`${date}_${uuid}`);
    if (!media || media.overlay) continue;
    media.overlay = overlay!;
    groups.delete(key);
  }
}

/** Reads the extracted files, a few at a time, to know their CRC. */
async function readChecksums(parts: ZipPart[]) {
  const queue = parts.values();
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (const part of queue) if ('file' in part.from) part.crc = await checksum(part.from.file);
  }));
}

function findTimes(parts: ZipPart[], history: HistoryRow[]) {
  const files = parts.flatMap((part) => ('file' in part.from ? [{ part, modified: part.from.modified }] : []));
  const times = originalTimes(files.map(({ part, modified }) => ({
    date: MEDIA.exec(part.name)![1]!, kind: /\.mp4$/i.test(part.name) ? 'video' : 'photo', modified,
  })), history);
  files.forEach(({ part }, i) => { part.time = times[i]!; });
}

/** `known`: the rows of Snapchat's list saved by previous imports. */
export async function scanZips(zips: Origin[], known: HistoryRow[] = []): Promise<Scan> {
  const files = new Map<string, yauzl.ZipFile>();
  const groups = new Map<string, Group>();
  const folders: ZipPart[][] = [];
  const histories: HistoryRow[][] = [];
  const unknown: string[] = [];

  const open = async (part: ZipPart) => {
    const { from } = part;
    if ('file' in from) return openPart(part);
    return new Promise<Readable>((resolve, reject) =>
      files.get(from.zip)!.openReadStream(from.entry, (error, stream) => (error ? reject(error) : resolve(stream))));
  };
  const close = () => files.forEach((file) => file.close());

  const readZip = async (origin: Origin) => {
    const directory = await readDirectory(origin);
    if (directory.file) files.set(origin.path, directory.file);
    else {
      const parts = directory.media.map((m) => m.part);
      await readChecksums(parts);
      folders.push(parts.filter((part) => /-main\.\w+$/i.test(part.name)));
    }
    unknown.push(...directory.unknown);
    for (const { date, uuid, role, part } of directory.media) {
      const key = `${exportName(origin.path)}/${date}_${uuid}`;
      const group = groups.get(key) ?? { date, uuid };
      // Zips are read first, and know the exact time: an extracted copy never replaces them.
      if (!origin.folder || !group[role]) group[role] = part;
      groups.set(key, group);
    }
    if (directory.history) histories.push(parseHistory(await readAll(await open(directory.history))));
  };

  try {
    for (const zip of zips) {
      await readZip(zip).catch((error: Error) => {
        throw new UserError(`Impossible de lire « ${zip.name} ». ${userMessage(error, zip.folder ? 'Vérifie que ses fichiers s’ouvrent bien.' : 'Le fichier est peut-être abîmé : télécharge-le de nouveau.')}`);
      });
    }
  } catch (error) {
    close();
    throw error;
  }

  if (folders.length) {
    joinOverlays(groups);
    const history = [...known, ...histories.flat()];
    for (const parts of folders) findTimes(parts, history);
  }
  const memories: ScannedMemory[] = [];
  for (const { date, uuid, main, overlay } of groups.values()) {
    if (!main) {
      unknown.push(overlay!.name);
      continue;
    }
    memories.push({
      date, uuid,
      kind: /\.mp4$/i.test(main.name) ? 'video' : 'photo',
      fileTime: main.time!,
      mainSize: main.size,
      mainCrc: main.crc!,
      overlaySize: overlay?.size ?? null,
      overlayCrc: overlay?.crc ?? null,
      main,
      overlay: overlay ?? null,
    });
  }
  memories.sort((a, b) => (a.fileTime + a.uuid < b.fileTime + b.uuid ? -1 : 1));
  return { memories, histories, unknown, open, close };
}
