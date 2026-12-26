// Converts HEVC videos to H.264 in the background, one at a time.
import { randomUUID } from 'node:crypto';
import { open, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { mediaPath, type Db, type Memory } from '../db.ts';
import { removeFiles, type Library } from '../library.ts';
import { probe, toH264 } from './ffmpeg.ts';

const ATTEMPTS = 3;
const STALL_CHECK = 10_000;
/** Checks in a row without progress before giving up, i.e. 3 minutes. Time spent asleep does not count. */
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

  /** The video the user just opened goes first, even if the other one has to start over later. */
  prioritize(id: number) {
    if (this.current?.id !== id && !this.urgent.includes(id)) this.urgent.unshift(id);
    if (this.current && this.current.id !== id && !this.current.urgent) this.current.abort.abort();
    this.start();
  }

  /** Stops working on videos that were just deleted. */
  cancel(ids: number[]) {
    if (this.current && ids.includes(this.current.id)) this.current.abort.abort();
  }

  async stop() {
    this.stopped = true;
    this.current?.abort.abort();
    await this.loop;
  }

  private next(): { memory: Memory; urgent: boolean } | null {
    while (this.urgent.length) {
      const memory = this.db.memory(this.urgent.shift()!);
      if (memory?.convertState === 'pending') return { memory, urgent: true };
    }
    const memory = this.db.pendingConversions()[0];
    return memory ? { memory, urgent: false } : null;
  }

  /** Finishes removing files left by a crash or still open last time. */
  private clean() {
    return removeFiles(this.db.filesToClean(), this.db, this.library);
  }

  private async work() {
    await this.clean();
    for (let job = this.next(); job && !this.stopped; job = this.next()) {
      const abort = new AbortController();
      this.current = { id: job.memory.id, abort, urgent: job.urgent };
      try {
        await this.convert(job.memory, abort.signal);
      } catch (error) {
        // Interrupted by the app (closing, urgent video): it simply stays pending.
        if (!abort.signal.aborted) await this.failed(job.memory.id, error as Error);
      } finally {
        this.current = null;
      }
    }
  }

  /** Waking up the PC can break a conversion: retry before declaring it failed. */
  private async failed(id: number, error: Error) {
    const count = (this.failures.get(id) ?? 0) + 1;
    this.failures.set(id, count);
    if (count >= ATTEMPTS) {
      this.failures.delete(id);
      this.db.conversionFailed(id, error.message);
    } else if (!this.stopped) await new Promise((done) => setTimeout(done, this.retryDelay));
  }

  /** Runs FFmpeg and stops it when it makes no progress at all, for example after a sleep. */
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
    const input = join(this.library.media, memory.mainFile);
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
      // Make sure the video is really on the disk before letting go of the original.
      const handle = await open(temp, 'r+');
      await handle.sync().finally(() => handle.close());
      this.db.planCleanup(mediaPath(mainFile));
      await rename(temp, join(this.library.media, mainFile));
      this.db.conversionDone(memory.id, mainFile);
      await this.clean();
    } finally {
      await rm(temp, { force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
    }
  }
}
