// Thumbnails of memories the user deleted, made from the zips so that they can be recognised before importing.
import { randomUUID } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Library } from '../library.ts';
import { unpack } from './extract.ts';
import { openPart, type ScannedMemory } from './scan.ts';

const PARALLEL = 3;
const PREFIX = 'preview-';

export class Previews {
  private library: Library;
  private items = new Map<number, ScannedMemory>();
  private files = new Map<number, Promise<string>>();
  private running = 0;
  private waiting: (() => void)[] = [];

  constructor(library: Library) {
    this.library = library;
  }

  /** Forgets the previous analysis, along with its files. */
  async reset(items = new Map<number, ScannedMemory>()) {
    this.items = items;
    this.files = new Map();
    const names = (await readdir(this.library.temp)).filter((name) => name.startsWith(PREFIX));
    await Promise.all(names.map((name) => rm(join(this.library.temp, name), { force: true }).catch(() => {})));
  }

  /** Name of the thumbnail in the temp folder, or null when the last analysis did not find this memory. */
  get(id: number): Promise<string> | null {
    const item = this.items.get(id);
    if (!item) return null;
    let file = this.files.get(id);
    if (!file) this.files.set(id, (file = this.make(item)));
    return file;
  }

  private async make(item: ScannedMemory) {
    if (this.running >= PARALLEL) await new Promise<void>((resume) => this.waiting.push(resume));
    else this.running++;
    const base = join(this.library.temp, PREFIX + randomUUID());
    const temp = { main: `${base}-main`, overlay: `${base}-overlay`, thumb: `${base}.webp` };
    try {
      await unpack(openPart, item, temp);
      return basename(temp.thumb);
    } finally {
      await Promise.all([temp.main, temp.overlay].map((file) => rm(file, { force: true }).catch(() => {})));
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}
