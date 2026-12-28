// Zips the user already extracted: finds their folders, and gives back what extracting lost (CRC and UTC time).
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { crc32 } from 'node:zlib';
import type { HistoryRow, Kind } from '../db.ts';
import { slot } from './match.ts';

/** Where media can be: a zip, or a folder that was extracted from one. */
export interface Origin { path: string; name: string; folder: boolean }

export const MEDIA = /^memories\/(\d{4}-\d\d-\d\d)_([0-9a-z-]+)-(main|overlay)\.(jpg|jpeg|png|webp|mp4)$/i;

const directory = (path: string) => readdir(path, { withFileTypes: true }).catch(() => []);
type Entries = Awaited<ReturnType<typeof directory>>;

const isExport = (entries: Entries) => entries.some((e) =>
  (e.isDirectory() ? e.name.toLowerCase() === 'memories' : MEDIA.test(`memories/${e.name}`) || e.name === 'memories_history.json'));

/**
 * The folder itself and those inside it, two levels down: tools often extract "x.zip" into "x/x".
 * What is inside an extracted export is not searched.
 */
export async function listFolders(root: string): Promise<Origin[]> {
  const search = async (path: string, name: string, depth: number): Promise<Origin[]> => {
    const entries = await directory(path);
    const found = isExport(entries);
    const own = found ? [{ path, name: name || basename(path) || path, folder: true }] : [];
    if (depth === 0 || (found && name)) return own;
    const inside = entries.filter((e) => e.isDirectory() && !(found && /^(memories|json|html)$/i.test(e.name)));
    const deeper = await Promise.all(inside.map((e) => search(join(path, e.name), name ? `${name}/${e.name}` : e.name, depth - 1)));
    return [...own, ...deeper.flat()];
  };
  return search(root, '', 2);
}

/** The files of an extracted export, named as they were in the zip. */
export async function folderFiles(root: string) {
  const files: { name: string; path: string }[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      const name = entry.name.toLowerCase();
      if (name !== 'memories' && name !== 'json') continue;
      for (const file of await readdir(path, { withFileTypes: true })) if (file.isFile()) files.push({ name: `${name}/${file.name}`, path: join(path, file.name) });
    } else if (MEDIA.test(`memories/${entry.name}`)) files.push({ name: `memories/${entry.name}`, path });
    else if (entry.name === 'memories_history.json') files.push({ name: `json/${entry.name}`, path });
  }
  return files;
}

/** Reading gigabytes takes a while: the import does not start again what the analysis has just done. */
const checksums = new Map<string, number>();

export async function checksum(path: string) {
  const { size, mtimeMs } = await stat(path);
  const key = `${path}/${size}/${mtimeMs}`;
  let crc = checksums.get(key);
  if (crc === undefined) {
    crc = 0;
    for await (const chunk of createReadStream(path, { highWaterMark: 1 << 20 })) crc = crc32(chunk as Buffer, crc);
    checksums.set(key, crc);
  }
  return crc;
}

const minutes = (date: Date) => -date.getTimezoneOffset();
/**
 * Zips hold the UTC time, but most tools take it for the local one, each with its own idea of summer time.
 * These are the shifts, in minutes, that give the UTC time back.
 */
const SHIFTS: ((time: Date) => number)[] = [
  () => minutes(new Date()),
  (time) => minutes(time),
  () => 0,
  (time) => minutes(new Date(time.getFullYear(), 0, 1)),
  (time) => minutes(new Date(time.getFullYear(), 6, 1)),
];

const shifted = (time: Date, shift: number) => {
  const ms = time.getTime() + shift * 60_000;
  return `${new Date(ms - (((ms % 2000) + 2000) % 2000)).toISOString().slice(0, 19)}Z`;
};

export interface ExtractedFile { date: string; kind: Kind; modified: Date }

/**
 * The UTC time of the files of one folder. The right shift is the one that Snapchat's list confirms most often, then the
 * one that agrees with the day in the file names. When the tool did not keep the times, only that day is left.
 */
export function originalTimes(files: ExtractedFile[], history: HistoryRow[]): string[] {
  const listed = new Set(history.map((row) => slot(row.takenAt, row.kind)));
  const isListed = (file: ExtractedFile, time: string) => listed.has(slot(time, file.kind));
  const isSameDay = (file: ExtractedFile, time: string) => time.startsWith(file.date);
  const ranked = SHIFTS.map((shift) => {
    let [rows, days] = [0, 0];
    for (const file of files) {
      const time = shifted(file.modified, shift(file.modified));
      if (!isSameDay(file, time)) continue;
      days++;
      if (isListed(file, time)) rows++;
    }
    return { shift, rows, days };
  }).sort((a, b) => b.rows - a.rows || b.days - a.days);
  return files.map((file) => {
    const times = ranked.map(({ shift }) => shifted(file.modified, shift(file.modified))).filter((time) => isSameDay(file, time));
    return times.find((time) => isListed(file, time)) ?? times[0] ?? `${file.date}T12:00:00Z`;
  });
}
