import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { findLibrary, type Ask } from '../desktop/libraryFolder.ts';
import { tempDir } from './fixtures.ts';

let temp: ReturnType<typeof tempDir>;
beforeEach(() => { temp = tempDir(); });
afterEach(() => temp.remove());

const makeLibrary = (path: string) => { mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'memories.db'), ''); };
/** Plays the answers in order, and keeps the questions. */
function user(answers: number[], folder: string | null = null) {
  const seen: string[] = [];
  const ask: Ask = {
    choose: async ({ message, detail }) => {
      seen.push(`${message}\n${detail}`);
      if (!answers.length) throw new Error('One question too many');
      return answers.shift()!;
    },
    folder: async () => folder,
  };
  return { ask, seen };
}
const find = (ask: Ask) => findLibrary(join(temp.dir, 'profile', 'config.json'), join(temp.dir, 'suggested'), ask);

it('asks on first launch only', async () => {
  const library = join(temp.dir, 'suggested');
  expect(await find(user([0]).ask)).toBe(library);
  makeLibrary(library);
  expect(await find(user([]).ask)).toBe(library);
});

it('uses exactly the chosen folder, even when it holds other files', async () => {
  const other = join(temp.dir, 'other');
  mkdirSync(other);
  writeFileSync(join(other, 'holidays.txt'), '');
  expect(await find(user([1, 0], other).ask)).toBe(other);
});

it('never takes over a folder of the user that has the name of its own', async () => {
  const [other, elsewhere] = [join(temp.dir, 'other'), join(temp.dir, 'elsewhere')];
  mkdirSync(join(other, 'temp'), { recursive: true });
  const { ask, seen } = user([1, 0, 1, 0]);
  ask.folder = ((folders) => async () => folders.shift()!)([other, elsewhere]);
  expect(await find(ask)).toBe(elsewhere);
  expect(seen[2]).toContain('« temp »');
});

it('remembers nothing when the user quits', async () => {
  expect(await find(user([2]).ask)).toBeNull();
  expect(await find(user([0]).ask)).toBe(join(temp.dir, 'suggested'));
});

it('asks again when the folder cannot be written', async () => {
  const elsewhere = join(temp.dir, 'elsewhere');
  const { ask, seen } = user([1, 0, 1, 0]);
  writeFileSync(join(temp.dir, 'blocked'), ''); // a file where a folder is needed
  ask.folder = ((folders) => async () => folders.shift()!)([join(temp.dir, 'blocked', 'inside'), elsewhere]);
  expect(await find(ask)).toBe(elsewhere);
  expect(seen[2]).toContain('Impossible d’enregistrer');
});

it('never replaces a library that vanished without asking', async () => {
  const library = join(temp.dir, 'suggested');
  await find(user([0]).ask);
  const { ask, seen } = user([0, 2]);
  expect(await find(ask)).toBeNull();
  expect(seen[0]).toContain('introuvables');
  const back = user([0]);
  back.ask.choose = async () => { makeLibrary(library); return 0; }; // the drive is plugged in
  expect(await find(back.ask)).toBe(library);
});
