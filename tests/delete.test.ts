import { describe, expect, it } from 'vitest';
import { jpg, main, over, overlay, video } from './fixtures.ts';
import { api, app, files, host, importAll, list, start, useApp, zip } from './harness.ts';

useApp();

const remove = (ids: unknown) => api('POST', '/api/memories/delete', { ids });
const counts = () => ['media', 'overlays', 'thumbs', 'temp'].map((folder) => files(folder).length);

describe('deleting memories', () => {
  it('removes the media, its overlay and its thumbnail, and nothing else', async () => {
    const day = '2024-01-02 10:00:00';
    await zip('a.zip', [main(1, await jpg('red')), main(2, await jpg('blue'), day), over(2, await overlay('white'), day)]);
    await importAll();
    const [target, other] = await list();
    expect((await remove([target!.id])).status).toBe(200);
    expect((await list()).map((m) => m.id)).toEqual([other!.id]);
    expect(counts()).toEqual([1, 0, 1, 0]);
    expect((await api('GET', `/api/memories/${target!.id}`)).status).toBe(404);
    await api('POST', '/api/discarded/restore', { ids: [target!.id] });
    expect(await list()).toHaveLength(1);
    expect((await app.inject({ url: `/files/media/${other!.id}`, headers: { host } })).statusCode).toBe(200);
  });

  it('deletes several at once and refuses an invalid list', async () => {
    await zip('a.zip', [main(1, await jpg('red')), main(2, await jpg('blue')), main(3, await jpg('green'))]);
    await importAll();
    for (const ids of [undefined, [], ['1'], [1.5]]) expect((await remove(ids)).status).toBe(400);
    expect(await list()).toHaveLength(3);
    await remove([1, 2, 2, 999]);
    expect((await list()).map((m) => m.id)).toEqual([3]);
    expect(counts()).toEqual([1, 0, 1, 0]);
  });

  it('does not come back with a new import, not even as an identical copy', async () => {
    const red = await jpg('red');
    await zip('a.zip', [main(1, red)]);
    await importAll();
    await remove([1]);
    await zip('b.zip', [main(1, red), main(2, red, '2024-03-01 10:00:00')]);
    expect(await importAll()).toMatchObject({ added: 0, toReview: 0, errors: [] });
    expect(await list()).toEqual([]);
    expect((await api('GET', '/api/missing')).body).toEqual([]);
  });

  it('closes a duplicate question left with a single version, and asks nothing about a deleted one', async () => {
    const red = await jpg('red');
    await zip('a.zip', [main(1, red), over(1, await overlay('blue')), main(2, red)]);
    await importAll();
    await remove([1]);
    expect((await api('GET', '/api/duplicates')).body).toEqual([]);
    await remove([2]);
    await zip('b.zip', [main(3, red), over(3, await overlay('white'))]);
    await importAll();
    expect(await list()).toHaveLength(1);
    expect((await api('GET', '/api/duplicates')).body).toEqual([]);
  });

  it('can delete a video while it is being converted', async () => {
    await zip('a.zip', [main(1, video('libx265', true, 'red', 20), '2024-01-01 10:00:00', 'mp4')]);
    await importAll();
    await app.close();
    await start(true);
    await expect.poll(() => files('temp').length, { interval: 5, timeout: 10_000 }).toBe(1);
    await remove([1]);
    await expect.poll(counts, { timeout: 5_000 }).toEqual([0, 0, 0, 0]);
    expect((await api('GET', '/api/state')).body).toMatchObject({ active: 0, conversion: { not_needed: 1 } });
  });
});
