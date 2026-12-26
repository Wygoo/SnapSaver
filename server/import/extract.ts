// Extracts from the zips only what the sorting selected, then stores it in the library.
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rename, rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, Writable, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Db, NewMemory } from '../db.ts';
import type { Library } from '../library.ts';
import { firstFrame, probe } from '../media/ffmpeg.ts';
import { imageSize, makeThumb, overlayFormat } from '../media/thumbs.ts';
import { classify, type Target, type Verdict } from './dedupe.ts';
import { matchHistory, type Match } from './match.ts';
import type { Scan, ScannedMemory, ZipPart } from './scan.ts';

const PARALLEL = 3;

export interface Summary { total: number; added: number; known: number; identical: number; toReview: number; bytes: number }
export interface ImportReport extends Summary { errors: { file: string; message: string }[]; ignored: string[] }
export interface Progress { done: number; total: number }

type Verdicts = Map<ScannedMemory, Verdict<ScannedMemory>>;

export function summarize(scan: Scan, verdicts: Verdicts): Summary {
  const count = (type: Verdict<unknown>['type']) => [...verdicts.values()].filter((v) => v.type === type).length;
  const bytes = [...verdicts].filter(([, v]) => v.type === 'new' || v.type === 'doubtful')
    .reduce((sum, [m]) => sum + m.mainSize + (m.overlaySize ?? 0), 0);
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

export async function importScan(scan: Scan, db: Db, library: Library, onProgress: (p: Progress) => void): Promise<ImportReport> {
  const verdicts: Verdicts = classify(scan.memories, db.sources());
  const summary = summarize(scan, verdicts);
  const disk = await statfs(library.root);
  // Margin: an H.264 video can be heavier than the original.
  const needed = summary.bytes * 1.5 + 500_000_000;
  if (summary.bytes > 0 && disk.bavail * disk.bsize < needed) {
    throw new Error(`Il faut environ ${Math.ceil(needed / 1e9)} Go libres pour cet import.`);
  }

  db.transaction(() => scan.histories.forEach((rows) => db.saveHistory(rows)));
  const matches = matchHistory(scan.memories, db.history());
  const imported = new Map<ScannedMemory, number>();
  const errors: ImportReport['errors'] = [];
  const resolve = (target: Target<ScannedMemory>) => ('memoryId' in target ? target.memoryId : imported.get(target.item));

  const work = [...verdicts].filter(([, v]) => v.type !== 'known');
  let done = 0;
  onProgress({ done: 0, total: work.length });

  const run = async (jobs: typeof work, parallel: number, action: (item: ScannedMemory, verdict: Verdict<ScannedMemory>) => Promise<void>) => {
    const queue = jobs.values();
    await Promise.all(Array.from({ length: parallel }, async () => {
      for (const [item, verdict] of queue) {
        try {
          await action(item, verdict);
        } catch (error) {
          errors.push({ file: item.main.entry.fileName, message: (error as Error).message });
        }
        onProgress({ done: ++done, total: work.length });
      }
    }));
  };

  await run(work.filter(([, v]) => v.type === 'new'), PARALLEL, async (item) => {
    imported.set(item, await store(scan, item, matches.get(item)!, db, library));
  });

  // Doubtful cases one by one, after the others: they may refer to each other. The group is created along
  // with the memory, so that an interruption never loses the question.
  await run(work.filter(([, v]) => v.type === 'doubtful'), 1, async (item, verdict) => {
    if (verdict.type !== 'doubtful') return;
    const others = verdict.with.map(resolve).filter((id) => id !== undefined);
    imported.set(item, await store(scan, item, matches.get(item)!, db, library, (id) => {
      // Nothing left to compare with if the user deleted the other versions.
      const remaining = others.filter((other) => db.memory(other)?.status !== 'deleted');
      if (remaining.length) db.addReview(verdict.reason, [...remaining, id]);
    }));
  });

  // Identical copies, once their original is in place.
  await run(work.filter(([, v]) => v.type === 'identical'), PARALLEL, async (item, verdict) => {
    if (verdict.type !== 'identical') return;
    const id = resolve(verdict.of);
    const original = id === undefined ? undefined : db.memory(id);
    if (!original) throw new Error('La copie d’origine n’a pas pu être importée');
    if (verdict.mustHash) {
      const main = await hashPart(scan, item.main);
      const overlay = item.overlay ? await hashPart(scan, item.overlay) : null;
      if (main !== original.mainSha || overlay !== original.overlaySha) {
        imported.set(item, await store(scan, item, matches.get(item)!, db, library));
        return;
      }
    }
    const { row, gpsUncertain } = matches.get(item)!;
    db.transaction(() => {
      db.addSource(item, original.id, 'merged');
      db.keepOldest(original.id, row, gpsUncertain);
    });
  });

  return { ...summary, errors, ignored: scan.unknown };
}

async function store(scan: Scan, item: ScannedMemory, match: Match, db: Db, library: Library, onStored?: (id: number) => void) {
  const name = randomUUID();
  const extension = item.kind === 'video' ? 'mp4' : item.main.entry.fileName.split('.').pop()!.toLowerCase();
  const mainFile = `${name}.${extension}`;
  const thumbFile = `${name}.webp`;
  const temp = { main: join(library.temp, `${name}-main`), overlay: join(library.temp, `${name}-overlay`), thumb: join(library.temp, `${name}-thumb`) };
  const placed: string[] = [];
  const place = async (from: string, to: string) => { await rename(from, to); placed.push(to); };

  try {
    const mainSha = await hashTo(await scan.open(item.main), createWriteStream(temp.main, { flush: true }));
    let overlaySha: string | null = null;
    let overlayFile: string | null = null;
    if (item.overlay) {
      overlaySha = await hashTo(await scan.open(item.overlay), createWriteStream(temp.overlay, { flush: true }));
      overlayFile = `${name}.${await overlayFormat(temp.overlay)}`;
    }
    const video = item.kind === 'video' ? await probe(temp.main) : null;
    const { width, height } = video ?? (await imageSize(temp.main));
    await makeThumb(video ? await firstFrame(temp.main) : temp.main, item.overlay ? temp.overlay : null, temp.thumb);

    await place(temp.main, join(library.media, mainFile));
    if (overlayFile) await place(temp.overlay, join(library.overlays, overlayFile));
    await place(temp.thumb, join(library.thumbs, thumbFile));

    const memory: NewMemory = {
      kind: item.kind, takenAt: match.row.takenAt, lat: match.row.lat, lon: match.row.lon, gpsUncertain: match.gpsUncertain,
      mainFile, mainSha, overlayFile, overlaySha, thumbFile, width, height,
      duration: video?.duration ?? null, hasAudio: video?.hasAudio ? 1 : 0,
      convertState: video && video.codec !== 'h264' ? 'pending' : 'not_needed',
    };
    return db.transaction(() => {
      const id = db.addMemory(memory, item);
      onStored?.(id);
      return id;
    });
  } catch (error) {
    await Promise.all(placed.map((file) => rm(file, { force: true }).catch(() => {})));
    throw error;
  } finally {
    await Promise.all(Object.values(temp).map((file) => rm(file, { force: true }).catch(() => {})));
  }
}
