// Lit le sommaire de tous les zips, sans rien décompresser, et regroupe chaque média avec son calque.
import { readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Readable } from 'node:stream';
import * as yauzl from 'yauzl';
import type { HistoryRow, Source } from '../db.ts';

export interface ZipPart { zip: string; entry: yauzl.Entry }
export interface ScannedMemory extends Source { main: ZipPart; overlay: ZipPart | null }
export interface Scan {
  memories: ScannedMemory[];
  /** Une liste par export : deux exports peuvent contenir les mêmes lignes. */
  histories: HistoryRow[][];
  /** Fichiers du dossier memories/ que l'app ne sait pas relier. */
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

/** « mydata~123-4.zip » et « mydata~123.zip » viennent du même export. */
const exportName = (zip: string) => basename(zip).replace(/(?:-\d+)?\.zip$/i, '');

/** L'heure DOS du zip, arrondie à 2 s. Snapchat l'écrit en UTC : on ne passe donc pas par le fuseau du PC. */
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

async function readAll(stream: Readable) {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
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
    const file = await new Promise<yauzl.ZipFile>((resolve, reject) =>
      yauzl.open(zip, { lazyEntries: true, autoClose: false }, (error, f) => (error ? reject(error) : resolve(f))));
    files.set(zip, file);
    let historyEntry: yauzl.Entry | undefined;
    await new Promise<void>((resolve, reject) => {
      file.on('error', reject);
      file.on('end', resolve);
      file.on('entry', (entry: yauzl.Entry) => {
        const name = entry.fileName;
        const match = MEDIA.exec(name);
        if (match) {
          const [, date, uuid, role] = match as unknown as [string, string, string, string];
          const key = `${exportName(zip)}/${date}_${uuid.toLowerCase()}`;
          const group = groups.get(key) ?? { date, uuid: uuid.toLowerCase() };
          group[role.toLowerCase() as 'main' | 'overlay'] = { zip, entry };
          groups.set(key, group);
        } else if (HISTORY.test(name)) historyEntry = entry;
        else if (/^memories\/.+/.test(name) && !/\.html$|\/$/.test(name)) unknown.push(name);
        file.readEntry();
      });
      file.readEntry();
    });
    if (historyEntry) histories.push(parseHistory(await readAll(await open({ zip, entry: historyEntry }))));
  };

  try {
    for (const zip of zips) {
      await readZip(zip).catch((error: Error) => {
        throw new Error(`Impossible de lire « ${basename(zip)} » : ${error.message}`);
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
