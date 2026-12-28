import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changeLibrary, readConfig, saveConfig, type Ask } from '../desktop/libraryFolder.ts';
import { moveLibrary } from '../desktop/moveLibrary.ts';
import { openDb } from '../server/db.ts';
import { lockLibrary, openLibrary } from '../server/library.ts';
import { tempDir } from './fixtures.ts';

let temp: ReturnType<typeof tempDir>;
let from: string;
let to: string;
beforeEach(() => {
  temp = tempDir();
  [from, to] = [join(temp.dir, 'old'), join(temp.dir, 'new')];
  openLibrary(from);
  const db = openDb(join(from, 'memories.db'));
  db.saveSetting('importFolder', 'here');
  db.close();
  for (const name of ['a', 'b', 'c']) writeFileSync(join(from, 'media', name), name.repeat(1000));
});
afterEach(() => temp.remove());

const expectMoved = () => {
  expect(readdirSync(join(to, 'media'))).toEqual(['a', 'b', 'c']);
  expect(readFileSync(join(to, 'media', 'b'), 'utf8')).toBe('b'.repeat(1000));
  const db = openDb(join(to, 'memories.db'));
  expect(db.setting('importFolder')).toBe('here');
  db.close();
};

describe('moving the library', () => {
  it('renames on the same drive, and leaves nothing behind', async () => {
    expect(await moveLibrary(from, to, () => {})).toEqual({ copied: false });
    expectMoved();
    expect(existsSync(from)).toBe(false);
  });

  it('leaves the other files of both folders alone', async () => {
    mkdirSync(join(from, 'holidays'));
    writeFileSync(join(from, 'holidays', 'notes.txt'), 'mine');
    mkdirSync(to);
    writeFileSync(join(to, 'other.txt'), 'also mine');
    for (const copy of [true, false]) {
      rmSync(join(to, 'memories.db'), { force: true });
      for (const name of ['media', 'overlays', 'thumbs']) rmSync(join(to, name), { recursive: true, force: true });
      await moveLibrary(from, to, () => {}, copy);
      expectMoved();
      expect(existsSync(join(to, 'holidays'))).toBe(false);
    }
    expect(readFileSync(join(from, 'holidays', 'notes.txt'), 'utf8')).toBe('mine');
    expect(readdirSync(from)).toEqual(['holidays']);
    expect(readFileSync(join(to, 'other.txt'), 'utf8')).toBe('also mine');
  });

  it('can move up into the folder that holds it', async () => {
    await moveLibrary(from, temp.dir, () => {});
    expect(existsSync(from)).toBe(false);
    expect(readdirSync(join(temp.dir, 'media'))).toEqual(['a', 'b', 'c']);
  });

  it('copies to another drive, and never deletes the old folder', async () => {
    const seen: number[] = [];
    expect(await moveLibrary(from, to, (percent) => seen.push(percent), true)).toEqual({ copied: true });
    expectMoved();
    expect(readdirSync(join(from, 'media'))).toEqual(['a', 'b', 'c']);
    expect(existsSync(join(from, 'memories.db'))).toBe(true);
    expect([seen[0], seen.at(-1)]).toEqual([0, 100]);
  });

  it('continues an interrupted copy, replacing what was cut', async () => {
    mkdirSync(join(to, 'media'), { recursive: true });
    writeFileSync(join(to, 'media', 'a'), 'a'.repeat(1000));
    writeFileSync(join(to, 'media', 'b'), 'b');
    await moveLibrary(from, to, () => {}, true);
    expectMoved();
  });

  it('continues a move cut between two folders', async () => {
    await moveLibrary(from, to, () => {});
    // As if the database had not been moved yet.
    openLibrary(from);
    writeFileSync(join(from, 'memories.db'), readFileSync(join(to, 'memories.db')));
    rmSync(join(to, 'memories.db'));
    await moveLibrary(from, to, () => {});
    expectMoved();
  });

  it('puts everything back when it fails', async () => {
    mkdirSync(join(to, 'thumbs'), { recursive: true });
    writeFileSync(join(to, 'thumbs', 'other'), ''); // in the way
    writeFileSync(join(from, 'thumbs', 'a'), '');
    await expect(moveLibrary(from, to, () => {})).rejects.toThrow();
    expect(readdirSync(join(from, 'media'))).toEqual(['a', 'b', 'c']);
    expect(existsSync(join(from, 'memories.db'))).toBe(true);
    expect(existsSync(join(to, 'memories.db'))).toBe(false);
  });

  it('refuses a library that is open', async () => {
    const unlock = lockLibrary(openLibrary(from));
    await expect(moveLibrary(from, to, () => {})).rejects.toThrow('déjà ouverte');
    unlock();
  });
});

describe('choosing another folder', () => {
  const config = () => join(temp.dir, 'config.json');
  const change = (folder: string | null, answer = 0) => {
    const ask: Ask = { folder: async () => folder, choose: async () => answer };
    return changeLibrary(config(), from, ask);
  };
  beforeEach(() => { saveConfig(config(), from); mkdirSync(to); });

  it('writes the move down, to be done at the next start', async () => {
    expect(await change(to, 0)).toBe(true);
    expect(readConfig(config())).toEqual({ library: from, moveTo: to });
  });
  it('uses exactly the chosen folder, even when it holds other files', async () => {
    writeFileSync(join(to, 'holidays.txt'), '');
    expect(await change(to, 0)).toBe(true);
    expect(readConfig(config()).moveTo).toBe(to);
  });
  it('refuses a folder whose own files the app could touch', async () => {
    mkdirSync(join(to, 'temp'));
    await expect(change(to)).rejects.toThrow('« temp »');
    expect(readConfig(config())).toEqual({ library: from, moveTo: null });
  });
  it('can start an empty library, which then opens without a question', async () => {
    expect(await change(to, 1)).toBe(true);
    expect(readConfig(config())).toEqual({ library: to, moveTo: null });
    expect(existsSync(join(to, 'memories.db'))).toBe(true);
    // Back to the first one.
    expect(await changeLibrary(config(), to, { folder: async () => from, choose: async () => 0 })).toBe(true);
    expect(readConfig(config()).library).toBe(from);
  });
  it('changes nothing when cancelled', async () => {
    expect(await change(null)).toBe(false);
    expect(await change(to, 2)).toBe(false);
    expect(readConfig(config())).toEqual({ library: from, moveTo: null });
  });
  it('refuses the current folder, or one inside it', async () => {
    await expect(change(from)).rejects.toThrow('déjà dans ce dossier');
    await expect(change(join(from, 'media'))).rejects.toThrow('à l’intérieur');
  });
});
