// Reads the directory of every zip, without extracting anything, and pairs each media with its overlay.
import { readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Readable } from 'node:stream';
import * as yauzl from 'yauzl';
import type { HistoryRow, Source } from '../db.ts';
import { UserError, userMessage } from '../errors.ts';

export interface ZipPart { zip: string; entry: yauzl.Entry }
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

const MEDIA = /^memories\/(\d{4}-\d\d-\d\d)_([0-9a-z-]+)-(main|overlay)\.(jpg|jpeg|png|webp|mp4)$/i;
const HISTORY = /^json\/memories_history\.json$/;

export async function listZips(folder: string) {
  const names = await readdir(folder);
  return names.filter((n) => n.toLowerCase().endsWith('.zip')).sort().map((n) => join(folder, n));
}

/** "mydata~123-4.zip" and "mydata~123.zip" come from the same export. */
const exportName = (zip: string) => basename(zip).replace(/(?:-\d+)?\.zip$/i, '');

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
export async function openPart({ zip, entry }: ZipPart) {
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
  file: yauzl.ZipFile;
  media: { date: string; uuid: string; role: 'main' | 'overlay'; entry: yauzl.Entry }[];
  history: yauzl.Entry | null;
  unknown: string[];
}

const openZip = (zip: string) => new Promise<yauzl.ZipFile>((resolve, reject) =>
  yauzl.open(zip, { lazyEntries: true, autoClose: false }, (error, file) => (error ? reject(error) : resolve(file))));

/** Lists what a zip contains without extracting anything. The caller closes the file. */
async function readDirectory(zip: string): Promise<ZipDirectory> {
  const file = await openZip(zip);
  const directory: ZipDirectory = { file, media: [], history: null, unknown: [] };
  try {
    await new Promise<void>((resolve, reject) => {
      file.on('error', reject);
      file.on('end', resolve);
      file.on('entry', (entry: yauzl.Entry) => {
        const name = entry.fileName;
        const match = MEDIA.exec(name);
        if (match) {
          const [, date, uuid, role] = match as unknown as [string, string, string, string];
          directory.media.push({ date, uuid: uuid.toLowerCase(), role: role.toLowerCase() as 'main' | 'overlay', entry });
        } else if (HISTORY.test(name)) directory.history = entry;
        else if (/^memories\/.+/.test(name) && !/\.html$|\/$/.test(name)) directory.unknown.push(name);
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
  /** 'other' is not a memories export. */
  state: 'readable' | 'other' | 'damaged';
  media: number;
  /** Media of this zip that were never imported. */
  added: number;
}

/** Compares a zip with the registry, whatever its name: a renamed copy is still recognised. */
export async function summarizeZip(zip: string, isKnown: (part: ZipPartIdentity) => boolean): Promise<ZipSummary> {
  const name = basename(zip);
  try {
    const { file, media, history } = await readDirectory(zip);
    file.close();
    const all = new Set<string>();
    const added = new Set<string>();
    for (const { date, uuid, role, entry } of media) {
      const key = `${date}_${uuid}`;
      all.add(key);
      if (!isKnown({ date, uuid, role, size: entry.uncompressedSize, crc: entry.crc32 })) added.add(key);
    }
    return { name, state: media.length || history ? 'readable' : 'other', media: all.size, added: added.size };
  } catch {
    return { name, state: 'damaged', media: 0, added: 0 };
  }
}

export interface ZipPartIdentity { date: string; uuid: string; role: 'main' | 'overlay'; size: number; crc: number }
const partKey = (p: ZipPartIdentity) => `${p.date}/${p.uuid}/${p.role}/${p.size}/${p.crc}`;

/** Recognises the parts already imported. The media and its overlay count separately: they may come from two zips. */
export function knownParts(registry: Source[]) {
  const keys = new Set<string>();
  for (const { date, uuid, mainSize, mainCrc, overlaySize, overlayCrc } of registry) {
    keys.add(partKey({ date, uuid, role: 'main', size: mainSize, crc: mainCrc }));
    if (overlaySize !== null && overlayCrc !== null) keys.add(partKey({ date, uuid, role: 'overlay', size: overlaySize, crc: overlayCrc }));
  }
  return (part: ZipPartIdentity) => keys.has(partKey(part));
}

export async function scanZips(zips: string[]): Promise<Scan> {
  const files = new Map<string, yauzl.ZipFile>();
  const groups = new Map<string, { date: string; uuid: string; main?: ZipPart; overlay?: ZipPart }>();
  const histories: HistoryRow[][] = [];
  const unknown: string[] = [];

  const open = ({ zip, entry }: ZipPart) =>
    new Promise<Readable>((resolve, reject) =>
      files.get(zip)!.openReadStream(entry, (error, stream) => (error ? reject(error) : resolve(stream))));
  const close = () => files.forEach((file) => file.close());

  const readZip = async (zip: string) => {
    const directory = await readDirectory(zip);
    files.set(zip, directory.file);
    unknown.push(...directory.unknown);
    for (const { date, uuid, role, entry } of directory.media) {
      const key = `${exportName(zip)}/${date}_${uuid}`;
      const group = groups.get(key) ?? { date, uuid };
      group[role] = { zip, entry };
      groups.set(key, group);
    }
    if (directory.history) histories.push(parseHistory(await readAll(await open({ zip, entry: directory.history }))));
  };

  try {
    for (const zip of zips) {
      await readZip(zip).catch((error: Error) => {
        throw new UserError(`Impossible de lire « ${basename(zip)} ». ${userMessage(error, 'Le fichier est peut-être abîmé : télécharge-le de nouveau.')}`);
      });
    }
  } catch (error) {
    close();
    throw error;
  }

  const memories: ScannedMemory[] = [];
  for (const { date, uuid, main, overlay } of groups.values()) {
    if (!main) {
      unknown.push(overlay!.entry.fileName);
      continue;
    }
    memories.push({
      date, uuid,
      kind: /\.mp4$/i.test(main.entry.fileName) ? 'video' : 'photo',
      fileTime: dosTime(main.entry.lastModFileDate, main.entry.lastModFileTime),
      mainSize: main.entry.uncompressedSize,
      mainCrc: main.entry.crc32,
      overlaySize: overlay?.entry.uncompressedSize ?? null,
      overlayCrc: overlay?.entry.crc32 ?? null,
      main,
      overlay: overlay ?? null,
    });
  }
  memories.sort((a, b) => (a.fileTime + a.uuid < b.fileTime + b.uuid ? -1 : 1));
  return { memories, histories, unknown, open, close };
}
