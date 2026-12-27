// Extracts from the zips only what the sorting selected, then stores it in the library.
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rename, rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, Writable, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Db, Memory, NewMemory } from '../db.ts';
import { UserError, userMessage } from '../errors.ts';
import type { Library } from '../library.ts';
import { firstFrame, probe } from '../media/ffmpeg.ts';
import { imageSize, makeThumb, overlayFormat } from '../media/thumbs.ts';
import { classify, type Target, type Verdict } from './dedupe.ts';
import { matchHistory } from './match.ts';
import type { Scan, ScannedMemory, ZipPart } from './scan.ts';

const PARALLEL = 3;

/** A memory the user deleted, found again in the zips. */
export interface DeletedMemory { id: number; type: Memory['kind']; date: string; duration: number | null; bytes: number }

export interface Summary { total: number; added: number; known: number; identical: number; toReview: number; bytes: number }
export interface ImportReport extends Summary {
  /** Memories really added to the library, whatever the analysis announced. */
  stored: number;
  restored: number;
  errors: { file: string; message: string }[];
  ignored: string[];
}
export interface Progress { done: number; total: number }

type Verdicts = Map<ScannedMemory, Verdict<ScannedMemory>>;

const size = (m: ScannedMemory) => m.mainSize + (m.overlaySize ?? 0);

/** The id of the deleted memory this file belongs to, if any. */
function deletedId(verdict: Verdict<unknown>, db: Db) {
  if ((verdict.type !== 'known' && verdict.type !== 'identical') || !('memoryId' in verdict.of)) return null;
  return db.memory(verdict.of.memoryId)?.status === 'deleted' ? verdict.of.memoryId : null;
}

/** Deleted memories present in the zips, each with the file that can bring it back. */
export function findDeleted(verdicts: Verdicts, db: Db) {
  const found = new Map<number, ScannedMemory>();
  for (const [item, verdict] of verdicts) {
    const id = deletedId(verdict, db);
    if (id !== null && (verdict.type === 'known' || !found.has(id))) found.set(id, item);
  }
  return found;
}

export const describeDeleted = (found: Map<number, ScannedMemory>, db: Db): DeletedMemory[] =>
  [...found].map(([id, item]) => {
    const memory = db.memory(id)!;
    return { id, type: memory.kind, date: memory.takenAt, duration: memory.duration, bytes: size(item) };
  }).sort((a, b) => (a.date < b.date ? 1 : -1));

export function summarize(scan: Scan, verdicts: Verdicts, db: Db): Summary {
  const count = (type: Verdict<unknown>['type']) =>
    [...verdicts.values()].filter((v) => v.type === type && deletedId(v, db) === null).length;
  const bytes = [...verdicts].filter(([, v]) => v.type === 'new' || v.type === 'doubtful')
    .reduce((sum, [m]) => sum + size(m), 0);
  return {
    total: scan.memories.length, added: count('new'), known: count('known'),
    identical: count('identical'), toReview: count('doubtful'), bytes,
  };
}

async function hashTo(stream: Readable, destination: Writable) {
  const hash = createHash('sha256');
  const tap = new Transform({ transform(chunk: Buffer, _encoding, done) { hash.update(chunk); done(null, chunk); } });
  await pipeline(stream, tap, destination);
  return hash.digest('hex');
}
const hashPart = async (scan: Scan, part: ZipPart) =>
  hashTo(await scan.open(part), new Writable({ write(_chunk, _encoding, done) { done(); } }));

/** `restore` lists the deleted memories the user wants back. */
export async function importScan(
  scan: Scan, db: Db, library: Library, restore: number[], onProgress: (p: Progress) => void,
): Promise<ImportReport> {
  const verdicts: Verdicts = classify(scan.memories, db.sources());
  const summary = summarize(scan, verdicts, db);
  const deleted = findDeleted(verdicts, db);
  const wanted = [...new Set(restore)].flatMap((id) => (deleted.has(id) ? [{ id, item: deleted.get(id)! }] : []));
  const bytes = summary.bytes + wanted.reduce((sum, { item }) => sum + size(item), 0);
  const disk = await statfs(library.root);
  // Margin: an H.264 video can be heavier than the original.
  const needed = bytes * 1.5 + 500_000_000;
  if (bytes > 0 && disk.bavail * disk.bsize < needed) {
    throw new UserError(`Il faut environ ${Math.ceil(needed / 1e9)} Go libres pour cet import.`);
  }

  db.transaction(() => scan.histories.forEach((rows) => db.saveHistory(rows)));
  const matches = matchHistory(scan.memories, db.history());
  const imported = new Map<ScannedMemory, number>();
  const errors: ImportReport['errors'] = [];
  const resolve = (target: Target<ScannedMemory>) => ('memoryId' in target ? target.memoryId : imported.get(target.item));

  const work = [...verdicts].filter(([, v]) => v.type !== 'known');
  const total = work.length + wanted.length;
  let done = 0;
  let restored = 0;
  onProgress({ done: 0, total });

  const run = async <T>(jobs: [ScannedMemory, T][], parallel: number, action: (item: ScannedMemory, detail: T) => Promise<void>) => {
    const queue = jobs.values();
    await Promise.all(Array.from({ length: parallel }, async () => {
      for (const [item, detail] of queue) {
        try {
          await action(item, detail);
        } catch (error) {
          errors.push({ file: item.main.entry.fileName, message: userMessage(error, 'Ce fichier est illisible.') });
        }
        onProgress({ done: ++done, total });
      }
    }));
  };

  const inTransaction = <T>(save: (files: StoredFiles) => T) => (files: StoredFiles) => db.transaction(() => save(files));

  // Before the identical copies, which would otherwise be merged into a memory that is still deleted.
  await run(wanted.map(({ id, item }): [ScannedMemory, number] => [item, id]), PARALLEL, async (item, id) => {
    const { mainSha, overlaySha } = db.memory(id)!;
    await store(scan, item, library, inTransaction((files) => {
      // Same size and CRC but another content: the identical copies below will see it and store it as new.
      if (files.mainSha !== mainSha || files.overlaySha !== overlaySha) throw new UserError('Ce fichier a changé depuis sa suppression.');
      db.undelete(id, files);
      const twins = db.activeDuplicates(id).filter((m) => m.mainSha === mainSha);
      if (twins.length) db.addReview('same_image', [...twins.map((m) => m.id), id]);
    }));
    restored++;
  });

  const add = (item: ScannedMemory) => (files: StoredFiles) => {
    const { row, gpsUncertain } = matches.get(item)!;
    return db.addMemory({ kind: item.kind, takenAt: row.takenAt, lat: row.lat, lon: row.lon, gpsUncertain, ...files }, item);
  };
  await run(work.filter(([, v]) => v.type === 'new'), PARALLEL, async (item) => {
    imported.set(item, await store(scan, item, library, inTransaction(add(item))));
  });

  // Doubtful cases one by one, after the others: they may refer to each other. The group is created along
  // with the memory, so that an interruption never loses the question.
  await run(work.filter(([, v]) => v.type === 'doubtful'), 1, async (item, verdict) => {
    if (verdict.type !== 'doubtful') return;
    const others = verdict.with.map(resolve).filter((id) => id !== undefined);
    imported.set(item, await store(scan, item, library, inTransaction((files) => {
      const id = add(item)(files);
      // Nothing left to compare with if the user deleted the other versions.
      const remaining = others.filter((other) => db.memory(other)?.status !== 'deleted');
      if (remaining.length) db.addReview(verdict.reason, [...remaining, id]);
      return id;
    })));
  });

  // Identical copies, once their original is in place.
  await run(work.filter(([, v]) => v.type === 'identical'), PARALLEL, async (item, verdict) => {
    if (verdict.type !== 'identical') return;
    const id = resolve(verdict.of);
    const original = id === undefined ? undefined : db.memory(id);
    if (!original) throw new UserError('La copie d’origine n’a pas pu être importée.');
    if (verdict.mustHash) {
      const main = await hashPart(scan, item.main);
      const overlay = item.overlay ? await hashPart(scan, item.overlay) : null;
      if (main !== original.mainSha || overlay !== original.overlaySha) {
        imported.set(item, await store(scan, item, library, inTransaction(add(item))));
        return;
      }
    }
    const { row, gpsUncertain } = matches.get(item)!;
    db.transaction(() => {
      db.addSource(item, original.id, 'merged');
      db.keepOldest(original.id, row, gpsUncertain);
    });
  });

  return { ...summary, stored: imported.size, restored, errors, ignored: scan.unknown };
}

type TempFiles = Record<'main' | 'overlay' | 'thumb', string>;

/** Writes the media and its overlay to temporary files, and makes the thumbnail. */
export async function unpack(open: Scan['open'], item: ScannedMemory, temp: TempFiles) {
  const mainSha = await hashTo(await open(item.main), createWriteStream(temp.main, { flush: true }));
  const overlaySha = item.overlay ? await hashTo(await open(item.overlay), createWriteStream(temp.overlay, { flush: true })) : null;
  const video = item.kind === 'video' ? await probe(temp.main) : null;
  const { width, height } = video ?? (await imageSize(temp.main));
  await makeThumb(video ? await firstFrame(temp.main) : temp.main, item.overlay ? temp.overlay : null, temp.thumb);
  return { mainSha, overlaySha, video, width, height };
}

type StoredFiles = Omit<NewMemory, 'kind' | 'takenAt' | 'lat' | 'lon' | 'gpsUncertain'>;

/** Puts the files in the library, then lets `save` record them. The files are removed if it fails. */
async function store<T>(scan: Scan, item: ScannedMemory, library: Library, save: (files: StoredFiles) => T) {
  const name = randomUUID();
  const extension = item.kind === 'video' ? 'mp4' : item.main.entry.fileName.split('.').pop()!.toLowerCase();
  const mainFile = `${name}.${extension}`;
  const thumbFile = `${name}.webp`;
  const temp = { main: join(library.temp, `${name}-main`), overlay: join(library.temp, `${name}-overlay`), thumb: join(library.temp, `${name}-thumb`) };
  const placed: string[] = [];
  const place = async (from: string, to: string) => { await rename(from, to); placed.push(to); };

  try {
    const { mainSha, overlaySha, video, width, height } = await unpack(scan.open, item, temp);
    const overlayFile = item.overlay ? `${name}.${await overlayFormat(temp.overlay)}` : null;

    await place(temp.main, join(library.media, mainFile));
    if (overlayFile) await place(temp.overlay, join(library.overlays, overlayFile));
    await place(temp.thumb, join(library.thumbs, thumbFile));

    return save({
      mainFile, mainSha, overlayFile, overlaySha, thumbFile, width, height,
      duration: video?.duration ?? null, hasAudio: video?.hasAudio ? 1 : 0,
      convertState: video && video.codec !== 'h264' ? 'pending' : 'not_needed',
    });
  } catch (error) {
    await Promise.all(placed.map((file) => rm(file, { force: true }).catch(() => {})));
    throw error;
  } finally {
    await Promise.all(Object.values(temp).map((file) => rm(file, { force: true }).catch(() => {})));
  }
}
