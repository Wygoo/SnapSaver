import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { originalTimes } from '../server/import/folders.ts';
import type { ZipSummary } from '../server/import/scan.ts';
import { history, jpg, main, over, overlay, type FakeFile } from './fixtures.ts';
import { api, files, importAll, list, temp, useApp, zip } from './harness.ts';

useApp();

/** Extracts like the Windows Explorer: the UTC time of the zip is taken for the local one. */
function extract(folder: string, contents: FakeFile[], keepTimes = true) {
  for (const { name, data, time = '2024-01-01 10:00:00' } of contents) {
    const path = join(temp.dir, folder, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
    const date = keepTimes ? new Date(time.replace(' ', 'T')) : new Date();
    utimesSync(path, date, date);
  }
}
const found = async () => (await api<ZipSummary[]>('GET', '/api/zips')).body.map((z) => [z.name, z.folder, z.state, z.added]);
const rows = history([['2024-07-05 10:00:01', 'Image', 48, 2], ['2024-01-05 10:00:01', 'Image', 43, 5]]);
const [red, blue, green, white] = [await jpg('red'), await jpg('blue'), await jpg('green'), await overlay('white')];

it('reads one extracted folder per zip as if everything were together', async () => {
  extract('mydata~1', [rows, main(1, red, '2024-07-05 10:00:00')]);
  extract('mydata~1-2/mydata~1-2', [main(2, blue, '2024-01-05 10:00:00')]);
  extract('mydata~1-3', [over(1, white, '2024-07-05 10:00:00')]);
  extract('holidays', [{ name: 'beach.jpg', data: green }]);
  expect(await found()).toEqual([['mydata~1', true, 'readable', 1], ['mydata~1-2/mydata~1-2', true, 'readable', 1], ['mydata~1-3', true, 'readable', 1]]);
  expect(await importAll()).toMatchObject({ stored: 2, errors: [], ignored: [] });
  expect((await list()).map((m) => [m.date, m.lat]).sort()).toEqual([['2024-01-05T10:00:01Z', 43], ['2024-07-05T10:00:01Z', 48]]);
  expect(files('overlays')).toHaveLength(1);
  expect((await found()).map((z) => z[3])).toEqual([0, 0, 0]);
  expect(await importAll()).toMatchObject({ stored: 0, known: 2 });
});

it('pairs a media with its overlay even when the folders were renamed', async () => {
  extract('first', [main(1, red)]);
  extract('second', [over(1, white)]);
  expect(await importAll()).toMatchObject({ stored: 1, ignored: [] });
  expect(files('overlays')).toHaveLength(1);
});

it('accepts the extracted folder itself, and its memories folder', async () => {
  extract('.', [main(1, red)]);
  extract('mydata~1-2', [main(2, blue)]);
  expect((await found()).map((z) => z[3])).toEqual([1, 1]);
  expect(await importAll()).toMatchObject({ stored: 2 });
  extract('loose', [{ ...main(3, green), name: main(3, green).name.replace('memories/', '') }]);
  expect(await importAll(['loose'])).toMatchObject({ stored: 1 });
});

it('recognises what was imported from the zip, and the other way round', async () => {
  await zip('mydata~1.zip', [main(1, red), over(1, white)]);
  await importAll();
  extract('copy', [main(1, red), over(1, white), main(2, blue)], false);
  expect(await found()).toEqual([['mydata~1.zip', false, 'readable', 0], ['copy', true, 'readable', 1]]);
  expect(await importAll()).toMatchObject({ stored: 1, known: 2, identical: 0, toReview: 0 });
  await zip('again.zip', [main(2, blue)]);
  expect(await importAll(['again.zip'])).toMatchObject({ stored: 0, known: 1 });
});

it('does not list a folder whose zip is there', async () => {
  await zip('mydata~1.zip', [main(1, red)]);
  extract('mydata~1', [main(1, red)]);
  extract('mydata~1-2', [main(2, blue)]);
  expect((await found()).map((z) => z[0])).toEqual(['mydata~1.zip', 'mydata~1-2']);
});

it('keeps the day when the times were lost by extracting', async () => {
  extract('a', [main(1, red, '2019-03-02 10:00:00')], false);
  await importAll();
  expect((await list())[0]!.date).toBe('2019-03-02T12:00:00Z');
});

it('finds the UTC time whatever the shift of the extracting tool', () => {
  const taken = ['2024-01-05T10:00:01Z', '2024-07-05T10:00:01Z', '2024-07-06T00:30:01Z'];
  const list = taken.map((takenAt) => ({ takenAt, kind: 'photo' as const, lat: null, lon: null }));
  const local = (time: string) => new Date(time.slice(0, 19));
  const winter = -new Date(2024, 0, 1).getTimezoneOffset() * 60_000;
  const tools = [(t: string) => new Date(t), local, (t: string) => new Date(Date.parse(t) - winter)];
  for (const tool of tools) {
    const extracted = taken.map((t) => ({ date: t.slice(0, 10), kind: 'photo' as const, modified: tool(t) }));
    expect(originalTimes(extracted, list)).toEqual(taken.map((t) => t.replace(':01Z', ':00Z')));
  }
});
