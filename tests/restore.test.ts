import { describe, expect, it } from 'vitest';
import type { PublicMemory } from '../server/app.ts';
import type { DeletedMemory, Summary } from '../server/import/extract.ts';
import { jpg, main, over, overlay, video } from './fixtures.ts';
import { api, app, files, host, importAll, list, useApp, zip } from './harness.ts';

useApp();

const day = (n: number) => `2024-01-0${n} 10:00:00`;
const remove = (...ids: number[]) => api('POST', '/api/memories/delete', { ids });
const analyze = async () => (await api<Summary & { deleted: DeletedMemory[] }>('POST', '/api/analyze', {})).body;
const status = async (url: string) => (await app.inject({ url, headers: { host } })).statusCode;

describe('importing deleted memories again', () => {
  it('lists them, shows them, and brings back only the chosen ones', async () => {
    await zip('a.zip', [
      main(1, await jpg('red'), day(1)), over(1, await overlay('white'), day(1)),
      main(2, await jpg('blue'), day(2)), main(3, video('libx265'), day(3), 'mp4'), main(4, await jpg('green'), day(4)),
    ]);
    await importAll();
    const before = await list();
    const id = (n: number) => before.find((m) => m.date.startsWith(`2024-01-0${n}`))!.id;
    await remove(id(1), id(2), id(3));

    const analysis = await analyze();
    expect(analysis).toMatchObject({ added: 0, known: 1, identical: 0 });
    expect(analysis.deleted.map((m) => m.id)).toEqual([id(3), id(2), id(1)]);
    const preview = await app.inject({ url: `/files/deleted/${id(3)}`, headers: { host } });
    expect([preview.statusCode, preview.headers['content-type']]).toEqual([200, 'image/webp']);
    expect(await status(`/files/deleted/${id(4)}`)).toBe(404);
    expect(files('temp')).toEqual([]); // no copy of a deleted memory stays on the disk

    expect(await importAll(undefined, [id(1), id(3), id(4), 999])).toMatchObject({ added: 0, restored: 2, errors: [] });
    expect((await list()).map((m) => [m.id, m.date, m.hasOverlay, m.conversion]))
      .toEqual(before.filter((m) => m.id !== id(2)).map((m) => [m.id, m.date, m.hasOverlay, m.conversion]));
    for (const m of await list()) expect(await status(`/files/media/${m.id}`)).toBe(200);
    expect(files('media')).toHaveLength(3);
    expect(files('temp')).toEqual([]);
    expect((await analyze()).deleted.map((m) => m.id)).toEqual([id(2)]);
  });

  it('proposes one memory for several copies, even in a new export', async () => {
    const red = await jpg('red');
    await zip('a.zip', [main(1, red, day(1))]);
    await importAll();
    await remove(1);
    await zip('a.zip', [main(8, red, day(2)), main(9, red, day(3))]);
    expect((await analyze()).deleted).toHaveLength(1);
    expect(await importAll(undefined, [1])).toMatchObject({ restored: 1, errors: [] });
    expect((await list()).map((m) => [m.id, m.date])).toEqual([[1, '2024-01-01T10:00:00Z']]);
  });

  it('asks again when the restored memory duplicates one in the gallery', async () => {
    const red = await jpg('red');
    await zip('a.zip', [main(1, red, day(1)), main(2, red, day(2)), over(2, await overlay('blue'), day(2))]);
    await importAll();
    await remove(1);
    await importAll(undefined, [1]);
    expect((await api('GET', '/api/state')).body).toMatchObject({ active: 2, reviews: 1, pendingDuplicates: { textVariants: 1 } });
  });
});

describe('discarded versions', () => {
  it('finds the version that was kept, and restores or deletes several at once', async () => {
    const [red, blue] = await Promise.all([jpg('red'), jpg('blue')]);
    const text = await overlay('white');
    await zip('a.zip', [main(1, red, day(1)), main(2, red, day(2)), over(2, text, day(2)), main(3, blue, day(3)), main(4, blue, day(4)), over(4, text, day(4))]);
    await api('POST', '/api/preferences', { name: 'textVariants', value: 'with' });
    await importAll();
    const discarded = async () => (await api<PublicMemory[]>('GET', '/api/discarded')).body;
    const [last, first] = await discarded();
    const twins = (await api<PublicMemory[]>('GET', `/api/memories/${first!.id}/duplicates`)).body;
    expect(twins.map((m) => [m.date, m.hasOverlay])).toEqual([['2024-01-02T10:00:00Z', true]]);
    await remove(last!.id);
    expect((await api('POST', '/api/discarded/restore', { ids: [] })).status).toBe(400);
    await api('POST', '/api/discarded/restore', { ids: [first!.id, last!.id] });
    expect(await discarded()).toEqual([]);
    expect(await list()).toHaveLength(3);
  });
});
