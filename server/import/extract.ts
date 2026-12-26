// Extrait des zips uniquement ce que le tri a retenu, puis l'enregistre dans la bibliothèque.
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

export interface Summary { total: number; nouvelles: number; connues: number; identiques: number; aVerifier: number; octets: number }
export interface ImportReport extends Summary { erreurs: { fichier: string; message: string }[]; ignores: string[] }
export interface Progress { fait: number; total: number }

type Verdicts = Map<ScannedMemory, Verdict<ScannedMemory>>;

export function summarize(scan: Scan, verdicts: Verdicts): Summary {
  const count = (type: Verdict<unknown>['type']) => [...verdicts.values()].filter((v) => v.type === type).length;
  const octets = [...verdicts].filter(([, v]) => v.type === 'nouvelle' || v.type === 'doute')
    .reduce((sum, [m]) => sum + m.mainSize + (m.overlaySize ?? 0), 0);
  return {
    total: scan.memories.length, nouvelles: count('nouvelle'), connues: count('connue'),
    identiques: count('identique'), aVerifier: count('doute'), octets,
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
  // Marge : une vidéo H.264 peut être plus lourde que l'originale.
  const needed = summary.octets * 1.5 + 500_000_000;
  if (summary.octets > 0 && disk.bavail * disk.bsize < needed) {
    throw new Error(`Il faut environ ${Math.ceil(needed / 1e9)} Go libres pour cet import.`);
  }

  db.transaction(() => scan.histories.forEach((rows) => db.saveHistory(rows)));
  const matches = matchHistory(scan.memories, db.history());
  const imported = new Map<ScannedMemory, number>();
  const erreurs: ImportReport['erreurs'] = [];
  const resolve = (target: Target<ScannedMemory>) => ('memoryId' in target ? target.memoryId : imported.get(target.item));

  const work = [...verdicts].filter(([, v]) => v.type !== 'connue');
  let done = 0;
  onProgress({ fait: 0, total: work.length });

  const run = async (jobs: typeof work, parallel: number, action: (item: ScannedMemory, verdict: Verdict<ScannedMemory>) => Promise<void>) => {
    const queue = jobs.values();
    await Promise.all(Array.from({ length: parallel }, async () => {
      for (const [item, verdict] of queue) {
        try {
          await action(item, verdict);
        } catch (error) {
          erreurs.push({ fichier: item.main.entry.fileName, message: (error as Error).message });
        }
        onProgress({ fait: ++done, total: work.length });
      }
    }));
  };

  await run(work.filter(([, v]) => v.type === 'nouvelle'), PARALLEL, async (item) => {
    imported.set(item, await store(scan, item, matches.get(item)!, db, library));
  });

  // Les cas douteux un par un, après les autres : ils peuvent se comparer entre eux. Le groupe est créé en
  // même temps que la memory, pour qu'une interruption ne fasse jamais oublier la question.
  await run(work.filter(([, v]) => v.type === 'doute'), 1, async (item, verdict) => {
    if (verdict.type !== 'doute') return;
    const others = verdict.with.map(resolve).filter((id) => id !== undefined);
    imported.set(item, await store(scan, item, matches.get(item)!, db, library, (id) => {
      if (others.length) db.addReview(verdict.reason, [...others, id]);
    }));
  });

  // Les copies identiques, une fois leur original en place.
  await run(work.filter(([, v]) => v.type === 'identique'), PARALLEL, async (item, verdict) => {
    if (verdict.type !== 'identique') return;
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
      db.addSource(item, original.id, 'fusionnee');
      db.keepOldest(original.id, row, gpsUncertain);
    });
  });

  return { ...summary, erreurs, ignores: scan.unknown };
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

    await place(temp.main, join(library.medias, mainFile));
    if (overlayFile) await place(temp.overlay, join(library.calques, overlayFile));
    await place(temp.thumb, join(library.miniatures, thumbFile));

    const memory: NewMemory = {
      kind: item.kind, takenAt: match.row.takenAt, lat: match.row.lat, lon: match.row.lon, gpsUncertain: match.gpsUncertain,
      mainFile, mainSha, overlayFile, overlaySha, thumbFile, width, height,
      duration: video?.duration ?? null, hasAudio: video?.hasAudio ? 1 : 0,
      convertState: video && video.codec !== 'h264' ? 'attente' : 'inutile',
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
