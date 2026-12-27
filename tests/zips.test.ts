import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { ZipSummary } from '../server/import/scan.ts';
import { history, jpg, main, over, overlay, writeZip } from './fixtures.ts';
import { api, importAll, picked, temp, useApp, zip } from './harness.ts';

useApp();

const zips = async () => (await api<ZipSummary[]>('GET', '/api/zips')).body.map((z) => [z.name, z.state, z.added, z.media]);

it('tells which zips were already imported, even renamed, and which are not usable', async () => {
  const [red, blue, white] = [await jpg('red'), await jpg('blue'), await overlay('white')];
  await zip('a.zip', [main(1, red), main(2, blue)]);
  await zip('list.zip', [history([])]);
  await zip('other.zip', [{ name: 'holidays.txt', data: Buffer.from('x') }]);
  writeFileSync(join(temp.dir, 'broken.zip'), 'nothing');
  expect(await zips()).toEqual([['a.zip', 'readable', 2, 2], ['broken.zip', 'damaged', 0, 0], ['list.zip', 'readable', 0, 0], ['other.zip', 'other', 0, 0]]);
  await importAll(['a.zip']);
  await zip('copy.zip', [main(1, red), main(2, blue), main(3, red, '2024-01-05 10:00:00')]);
  await zip('texts.zip', [over(1, white)]);
  expect((await zips()).filter(([, state]) => state === 'readable'))
    .toEqual([['a.zip', 'readable', 0, 2], ['copy.zip', 'readable', 1, 3], ['list.zip', 'readable', 0, 0], ['texts.zip', 'readable', 1, 1]]);
});

it('remembers the chosen folder, and changes nothing when the dialog is cancelled', async () => {
  const folder = join(temp.dir, 'été & co');
  mkdirSync(folder);
  await writeZip(join(folder, 'z.zip'), [main(1, await jpg('red'))]);
  picked.folder = folder;
  expect((await api('POST', '/api/import-folder')).body).toEqual({ folder });
  expect(await zips()).toEqual([['z.zip', 'readable', 1, 1]]);
  picked.folder = null;
  expect((await api('POST', '/api/import-folder')).body).toEqual({ folder: null });
  expect((await api('GET', '/api/state')).body).toMatchObject({ importFolder: folder });
});
