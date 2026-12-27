// Thumbnails of memories the user deleted, made from the zips so that they can be recognised before importing.
// They are kept in memory only: a deleted photo must not leave a copy in the library.
import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Library } from '../library.ts';
import { unpack } from './extract.ts';
import { openPart, type ScannedMemory } from './scan.ts';

const PARALLEL = 3;

export class Previews {
  private library: Library;
  private items = new Map<number, ScannedMemory>();
  private thumbs = new Map<number, Promise<Buffer>>();
  private running = 0;
  private waiting: (() => void)[] = [];

  constructor(library: Library) {
    this.library = library;
  }

  /** Forgets the previous analysis, along with its thumbnails. */
  reset(items = new Map<number, ScannedMemory>()) {
    this.items = items;
    this.thumbs = new Map();
  }

  /** The WebP thumbnail, or null when the last analysis did not find this memory. */
  get(id: number): Promise<Buffer> | null {
    const item = this.items.get(id);
    if (!item) return null;
    let thumb = this.thumbs.get(id);
    if (!thumb) this.thumbs.set(id, (thumb = this.make(item)));
    return thumb;
  }

  private async make(item: ScannedMemory) {
    if (this.running >= PARALLEL) await new Promise<void>((resume) => this.waiting.push(resume));
    else this.running++;
    const base = join(this.library.temp, randomUUID());
    const temp = { main: `${base}-main`, overlay: `${base}-overlay`, thumb: `${base}-thumb` };
    try {
      await unpack(openPart, item, temp);
      return await readFile(temp.thumb);
    } finally {
      await Promise.all(Object.values(temp).map((file) => rm(file, { force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})));
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}
