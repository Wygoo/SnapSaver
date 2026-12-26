import { statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PublicMemory } from '../server/app.ts';
import { history, jpg, main, over, overlay } from './fixtures.ts';
import { api, app, files, host, importAll, list, start, temp, zip, useApp } from './harness.ts';

useApp();

describe('import', () => {
  it('pairs a photo with its overlay across two zips, and detects WebP named .png', async () => {
    await zip('mydata~1.zip', [main(1, await jpg('red')), history([['2024-01-01 10:00:01', 'Image', 45.1, 5.7], ['2024-02-02 08:00:00', 'Video']])]);
    await zip('mydata~1-2.zip', [over(1, await overlay('blue'))]);
    const before = statSync(join(temp.dir, 'mydata~1.zip'));
    expect(await importAll()).toMatchObject({ total: 1, added: 1, errors: [] });
    expect(await list()).toMatchObject([{ date: '2024-01-01T10:00:01Z', lat: 45.1, lon: 5.7, hasOverlay: true, width: 90, height: 160 }]);
    expect(files('overlays')[0]).toMatch(/\.webp$/);
    expect((await api('GET', '/api/missing')).body).toEqual([{ day: '2024-02-02', count: 1 }]);
    const after = statSync(join(temp.dir, 'mydata~1.zip'));
    expect([after.size, after.mtimeMs]).toEqual([before.size, before.mtimeMs]);
    const image = await app.inject({ url: '/files/overlay/1', headers: { host } });
    expect(image.headers['content-type']).toBe('image/webp');
  });

  it('merges identical copies and keeps the oldest date', async () => {
    const red = await jpg('red');
    await zip('a.zip', [main(1, red, '2024-06-01 10:00:00'), main(2, red, '2024-01-01 10:00:00')]);
    expect(await importAll()).toMatchObject({ added: 1, identical: 1, toReview: 0 });
    expect((await list()).map((m) => m.date)).toEqual(['2024-01-01T10:00:00Z']);
    expect(files('media')).toHaveLength(1);
  });

  it('asks about doubtful duplicates, then remembers the answer', async () => {
    const red = await jpg('red');
    await zip('a.zip', [main(1, red), main(2, red, '2024-01-02 10:00:00'), over(2, await overlay('blue'), '2024-01-02 10:00:00')]);
    expect(await importAll()).toMatchObject({ added: 1, toReview: 1 });
    expect(await list()).toHaveLength(2);
    const [review] = (await api<{ id: number; memories: PublicMemory[] }[]>('GET', '/api/duplicates')).body;
    expect(review!.memories).toHaveLength(2);
    expect((await api('POST', `/api/duplicates/${review!.id}`, { keep: [] })).status).toBe(400);
    const keep = review!.memories.find((m) => m.hasOverlay)!;
    expect((await api('POST', `/api/duplicates/${review!.id}`, { keep: [keep.id] })).status).toBe(200);
    expect((await list()).map((m) => m.id)).toEqual([keep.id]);

    expect(await importAll()).toMatchObject({ known: 2, added: 0, toReview: 0 });
    expect((await api('GET', '/api/duplicates')).body).toEqual([]);
    const [hidden] = (await api<PublicMemory[]>('GET', '/api/discarded')).body;
    await api('POST', '/api/discarded/restore', { ids: [hidden!.id] });
    expect(await list()).toHaveLength(2);
  });

  it('adds only what is new in a second export, without removing anything', async () => {
    const [red, green, blue] = await Promise.all([jpg('red'), jpg('green'), jpg('blue')]);
    await zip('mydata~1.zip', [main(1, red), main(2, green, '2024-01-02 10:00:00')]);
    await importAll();
    const before = files('media');
    await zip('mydata~2.zip', [main(2, green, '2024-01-02 10:00:00'), main(3, blue, '2024-01-03 10:00:00')]);
    expect((await api('POST', '/api/analyze', { folder: temp.dir, zips: ['mydata~2.zip'] })).body)
      .toMatchObject({ total: 2, added: 1, known: 1, toReview: 0 });
    expect(await importAll(['mydata~2.zip'])).toMatchObject({ added: 1, known: 1 });
    expect(await list()).toHaveLength(3);
    expect(files('media')).toEqual(expect.arrayContaining(before));
    expect(await importAll()).toMatchObject({ added: 0, identical: 0, toReview: 0, bytes: 0 });
    expect(files('media')).toHaveLength(3);
  });

  it('resumes after an error or an interruption', async () => {
    const good = await jpg('red');
    await zip('a.zip', [main(1, good), main(2, Buffer.from('not an image'), '2024-01-02 10:00:00')]);
    const report = await importAll();
    expect(report.errors).toHaveLength(1);
    expect(files('temp')).toEqual([]);
    await app.close();
    writeFileSync(join(temp.dir, 'library', 'temp', 'leftover'), 'x');
    await zip('a.zip', [main(1, good), main(2, await jpg('blue'), '2024-01-02 10:00:00')]);
    await start();
    expect(files('temp')).toEqual([]);
    expect(await importAll()).toMatchObject({ known: 1, added: 1, errors: [] });
    expect(await list()).toHaveLength(2);
  });

  it('refuses a damaged zip with a clear message', async () => {
    writeFileSync(join(temp.dir, 'broken.zip'), 'nothing');
    const { status, body } = await api<{ error: string }>('POST', '/api/analyze', { folder: temp.dir });
    expect(status).toBe(400);
    expect(body.error).toContain('broken.zip');
  });
});

describe('local server protection', () => {
  it('refuses other sites and other host names', async () => {
    const status = async (headers: Record<string, string>) => (await app.inject({ url: '/api/memories', headers })).statusCode;
    expect(await status({ host })).toBe(200);
    expect(await status({ host: 'attacker.example' })).toBe(403);
    expect(await status({ host, origin: 'https://attacker.example' })).toBe(403);
    expect(await status({ host, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' })).toBe(403);
  });
});
