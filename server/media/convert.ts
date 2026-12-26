// Convertit en arrière-plan les vidéos HEVC en H.264, une à la fois.
import { randomUUID } from 'node:crypto';
import { open, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db, Memory } from '../db.ts';
import type { Library } from '../library.ts';
import { probe, toH264 } from './ffmpeg.ts';

const ATTEMPTS = 3;
const STALL_CHECK = 10_000;
/** Contrôles de suite sans progrès avant d'abandonner, soit 3 minutes. Le temps de veille du PC ne compte pas. */
const STALL_LIMIT = 18;

export class Converter {
  private db: Db;
  private library: Library;
  private urgent: number[] = [];
  private current: { id: number; abort: AbortController; urgent: boolean } | null = null;
  private loop: Promise<void> | null = null;
  private stopped = false;
  private failures = new Map<number, number>();
  private retryDelay: number;

  constructor(db: Db, library: Library, retryDelay = 5000) {
    this.retryDelay = retryDelay;
    this.db = db;
    this.library = library;
  }

  get currentId() {
    return this.current?.id ?? null;
  }

  start() {
    if (this.stopped) return;
    this.loop ??= this.work().finally(() => { this.loop = null; });
  }

  /** La vidéo que l'utilisateur vient d'ouvrir passe devant, quitte à recommencer l'autre plus tard. */
  prioritize(id: number) {
    if (this.current?.id !== id && !this.urgent.includes(id)) this.urgent.unshift(id);
    if (this.current && this.current.id !== id && !this.current.urgent) this.current.abort.abort();
    this.start();
  }

  async stop() {
    this.stopped = true;
    this.current?.abort.abort();
    await this.loop;
  }

  private next(): { memory: Memory; urgent: boolean } | null {
    while (this.urgent.length) {
      const memory = this.db.memory(this.urgent.shift()!);
      if (memory?.convertState === 'attente') return { memory, urgent: true };
    }
    const memory = this.db.pendingConversions()[0];
    return memory ? { memory, urgent: false } : null;
  }

  /** Finit d'effacer les fichiers laissés par une coupure ou encore ouverts la dernière fois. */
  private async clean() {
    for (const file of this.db.filesToClean()) {
      const removed = await rm(join(this.library.medias, file), { force: true, maxRetries: 3, retryDelay: 200 })
        .then(() => true, () => false);
      if (removed) this.db.cleanupDone(file);
    }
  }

  private async work() {
    await this.clean();
    for (let job = this.next(); job && !this.stopped; job = this.next()) {
      const abort = new AbortController();
      this.current = { id: job.memory.id, abort, urgent: job.urgent };
      try {
        await this.convert(job.memory, abort.signal);
      } catch (error) {
        // Interrompue par l'app (fermeture, vidéo prioritaire) : elle reste en attente, tout simplement.
        if (!abort.signal.aborted) await this.failed(job.memory.id, error as Error);
      } finally {
        this.current = null;
      }
    }
  }

  /** Un réveil du PC peut faire échouer une conversion : on réessaie avant de la déclarer en échec. */
  private async failed(id: number, error: Error) {
    const count = (this.failures.get(id) ?? 0) + 1;
    this.failures.set(id, count);
    if (count >= ATTEMPTS) {
      this.failures.delete(id);
      this.db.conversionFailed(id, error.message);
    } else if (!this.stopped) await new Promise((done) => setTimeout(done, this.retryDelay));
  }

  /** Lance FFmpeg et l'arrête s'il ne progresse plus du tout, par exemple après une veille. */
  private async encode(input: string, output: string, signal: AbortSignal) {
    const stalled = new AbortController();
    let size = -1;
    let still = 0;
    const timer = setInterval(async () => {
      const now = await stat(output).then((s) => s.size, () => 0);
      still = now === size ? still + 1 : 0;
      size = now;
      if (still >= STALL_LIMIT) stalled.abort();
    }, STALL_CHECK);
    try {
      await toH264(input, output, AbortSignal.any([signal, stalled.signal]));
    } catch (error) {
      throw stalled.signal.aborted ? new Error('La conversion ne progressait plus') : error;
    } finally {
      clearInterval(timer);
    }
  }

  private async convert(memory: Memory, signal: AbortSignal) {
    const input = join(this.library.medias, memory.mainFile);
    const temp = join(this.library.temp, `${randomUUID()}.mp4`);
    try {
      const before = await probe(input);
      await this.encode(input, temp, signal);
      const after = await probe(temp);
      const tolerance = Math.max(0.5, before.duration * 0.02);
      if (after.codec !== 'h264') throw new Error('La vidéo convertie n’est pas en H.264');
      if (Math.abs(after.duration - before.duration) > tolerance) throw new Error('La vidéo convertie n’a pas la bonne durée');
      if (after.hasAudio !== before.hasAudio) throw new Error('La vidéo convertie a perdu son son');
      if (Math.abs(after.width - before.width) > 1 || Math.abs(after.height - before.height) > 1) {
        throw new Error('La vidéo convertie n’a pas les bonnes dimensions');
      }
      const mainFile = `${randomUUID()}.mp4`;
      // S'assurer que la vidéo est vraiment écrite sur le disque avant de se séparer de l'original.
      const handle = await open(temp, 'r+');
      await handle.sync().finally(() => handle.close());
      this.db.planCleanup(mainFile);
      await rename(temp, join(this.library.medias, mainFile));
      this.db.conversionDone(memory.id, mainFile);
      await this.clean();
    } finally {
      await rm(temp, { force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
    }
  }
}
