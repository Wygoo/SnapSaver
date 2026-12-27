import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { PublicMemory } from '../server/app.ts';
import { jpg, main, over, overlay, video } from './fixtures.ts';
import { api, app, files, host, importAll, list, picked, revealed, temp, useApp, zip } from './harness.ts';

useApp();

const day = (n: number) => `2024-01-0${n} 10:00:00`;

describe('keeping a copy', () => {
  it('saves a photo with or without its texts, and a video as it is, without replacing anything', async () => {
    const blue = await jpg('blue');
    const clip = video('libx264');
    await zip('a.zip', [main(1, blue, day(1)), over(1, await overlay('white'), day(1)), main(2, clip, day(2), 'mp4'), over(2, await overlay('white'), day(2))]);
    await importAll();
    const [movie, photo] = await list();
    const folder = join(temp.dir, 'copies');
    mkdirSync(folder);
    const save = (id: number, texts: boolean) => api('POST', `/api/memories/${id}/save`, { texts });

    picked.folder = null;
    expect((await save(photo!.id, true)).body).toEqual({ folder: null });
    expect(readdirSync(folder)).toEqual([]);

    picked.folder = folder;
    expect((await save(photo!.id, true)).body).toEqual({ folder });
    expect(picked.request).toEqual({ purpose: 'save' });
    const [merged] = readdirSync(folder);
    expect(merged).toMatch(/^2024-01-0[12]_\d\d-00-00\.jpg$/);
    const { data, info } = await sharp(readFileSync(join(folder, merged!))).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([90, 160]);
    expect(Math.min(...data.subarray(0, 3))).toBeGreaterThan(245);

    await save(photo!.id, false);
    expect(readFileSync(join(folder, merged!.replace('.jpg', ' (2).jpg'))).equals(blue)).toBe(true);
    await save(movie!.id, true);
    expect(readFileSync(join(folder, readdirSync(folder).find((f) => f.endsWith('.mp4'))!)).equals(clip)).toBe(true);
    expect((await save(999, true)).status).toBe(404);
    picked.folder = join(temp.dir, 'gone');
    expect((await save(photo!.id, true)).status).toBe(400);
  });

  it('shows the file of a memory in its folder, but never a deleted one', async () => {
    await zip('a.zip', [main(1, await jpg('red'))]);
    await importAll();
    await api('POST', '/api/memories/1/reveal');
    expect(revealed).toEqual([join(temp.dir, 'library', 'media', files('media')[0]!)]);
    await api('POST', '/api/memories/delete', { ids: [1] });
    expect((await api('POST', '/api/memories/1/reveal')).status).toBe(404);
  });
});

describe('undoing an answer about duplicates', () => {
  const discarded = async () => (await api<PublicMemory[]>('GET', '/api/discarded')).body.map((m) => m.id);
  const setup = async () => {
    const red = await jpg('red');
    await zip('a.zip', [main(1, red, day(1)), main(2, red, day(2)), over(2, await overlay('blue'), day(2))]);
    await importAll();
    const [review] = (await api<{ id: number; memories: PublicMemory[] }[]>('GET', '/api/duplicates')).body;
    const [first, second] = review!.memories.map((m) => m.id) as [number, number];
    await api('POST', `/api/duplicates/${review!.id}`, { keep: [first] });
    expect(await discarded()).toEqual([second]);
    return { first, second };
  };

  it('asks the question again, once', async () => {
    await setup();
    expect((await api('POST', '/api/duplicates/undo')).status).toBe(200);
    expect(await discarded()).toEqual([]);
    expect((await api('GET', '/api/state')).body).toMatchObject({ active: 2, reviews: 1 });
    expect((await api('POST', '/api/duplicates/undo')).status).toBe(400);
  });

  it('refuses after a deletion, which must not be undone', async () => {
    const { second } = await setup();
    await api('POST', '/api/memories/delete', { ids: [second] });
    expect((await api('POST', '/api/duplicates/undo')).status).toBe(400);
    expect(await list()).toHaveLength(1);
  });
});

it('answers in French when a request makes no sense', async () => {
  const post = (payload: string) => app.inject({ method: 'POST', url: '/api/analyze', headers: { host, 'content-type': 'application/json' }, payload });
  expect((await post('{x')).json()).toEqual({ error: 'Cette demande n’est pas valide.' });
  expect((await post('null')).json()).toEqual({ error: 'Une erreur inattendue est survenue.' });
  expect((await api('GET', '/api/nothing')).body).toEqual({ error: 'Cette adresse n’existe pas.' });
});
