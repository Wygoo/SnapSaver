// Convertit en arrière-plan les vidéos HEVC en H.264, une à la fois.
import { randomUUID } from 'node:crypto';
import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db, Memory } from '../db.ts';
import type { Library } from '../library.ts';
import { probe, toH264 } from './ffmpeg.ts';

export class Converter {
  private db: Db;
  private library: Library;
  private urgent: number[] = [];
  private current: { id: number; abort: AbortController; urgent: boolean } | null = null;
  private loop: Promise<void> | null = null;
  private stopped = false;

  constructor(db: Db, library: Library) {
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

  private async work() {
    for (let job = this.next(); job && !this.stopped; job = this.next()) {
      const abort = new AbortController();
      this.current = { id: job.memory.id, abort, urgent: job.urgent };
      try {
        await this.convert(job.memory, abort.signal);
      } catch (error) {
        if (!abort.signal.aborted) this.db.conversionFailed(job.memory.id, (error as Error).message);
      } finally {
        this.current = null;
      }
    }
  }

  private async convert(memory: Memory, signal: AbortSignal) {
    const input = join(this.library.medias, memory.mainFile);
    const temp = join(this.library.temp, `${randomUUID()}.mp4`);
    try {
      const before = await probe(input);
      await toH264(input, temp, signal);
      const after = await probe(temp);
      const tolerance = Math.max(0.5, before.duration * 0.02);
      if (after.codec !== 'h264') throw new Error('La vidéo convertie n’est pas en H.264');
      if (Math.abs(after.duration - before.duration) > tolerance) throw new Error('La vidéo convertie n’a pas la bonne durée');
      if (after.hasAudio !== before.hasAudio) throw new Error('La vidéo convertie a perdu son son');
      if (Math.abs(after.width - before.width) > 1 || Math.abs(after.height - before.height) > 1) {
        throw new Error('La vidéo convertie n’a pas les bonnes dimensions');
      }
      const mainFile = `${randomUUID()}.mp4`;
      await rename(temp, join(this.library.medias, mainFile));
      this.db.conversionDone(memory.id, mainFile);
      // Le fichier peut être en cours de lecture : ne pas réussir à l'effacer n'est pas un échec.
      await rm(input, { force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
    } finally {
      await rm(temp, { force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
    }
  }
}
