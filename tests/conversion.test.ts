import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDb } from '../server/db.ts';
import { probe } from '../server/media/ffmpeg.ts';
import { jpg, main, video } from './fixtures.ts';
import { api, app, files, host, importAll, list, start, temp, zip, useApp } from './harness.ts';

useApp();

describe('conversion', () => {
  it('converts HEVC to H.264, keeps the sound, and leaves H.264 alone', async () => {
    const h264 = video('libx264');
    await zip('a.zip', [
      main(1, video('libx265'), '2024-01-01 10:00:00', 'mp4'),
      main(2, video('libx265', false, 'blue'), '2024-01-02 10:00:00', 'mp4'),
      main(3, h264, '2024-01-03 10:00:00', 'mp4'),
    ]);
    await importAll();
    expect((await list()).map((m) => [m.conversion, m.hasAudio])).toEqual([['not_needed', true], ['pending', false], ['pending', true]]);
    await app.close();
    await start(true);
    await expect.poll(async () => (await list()).map((m) => m.conversion), { timeout: 20_000 }).toEqual(['not_needed', 'done', 'done']);
    await expect.poll(() => files('media').length).toBe(3);
    const infos = await Promise.all(files('media').map((f) => probe(join(temp.dir, 'library', 'media', f))));
    expect(infos.map((i) => i.codec)).toEqual(['h264', 'h264', 'h264']);
    expect(infos.filter((i) => i.hasAudio)).toHaveLength(2);
    const untouched = files('media').some((f) => readFileSync(join(temp.dir, 'library', 'media', f)).equals(h264));
    expect(untouched).toBe(true);
    const part = await app.inject({ url: '/files/media/1', headers: { host, range: 'bytes=0-9' } });
    expect([part.statusCode, part.rawPayload.length]).toEqual([206, 10]);
  });
});

describe('interruptions during conversion', () => {
  const state = async () => (await list()).map((m) => m.conversion);
  const media = (name: string) => join(temp.dir, 'library', 'media', name);

  it('resumes a conversion cut by closing the app, without losing the original', async () => {
    await zip('a.zip', [main(1, video('libx265', true, 'red', 20), '2024-01-01 10:00:00', 'mp4')]);
    await importAll();
    const original = files('media');
    await app.close();
    await start(true);
    await expect.poll(() => files('temp').length, { interval: 5, timeout: 10_000 }).toBe(1);
    await app.close();
    expect(files('media')).toEqual(original);
    expect(files('temp')).toEqual([]);
    await start(true);
    await expect.poll(state, { timeout: 20_000 }).toEqual(['done']);
    await expect.poll(() => files('media').length).toBe(1);
    expect(files('media')).not.toEqual(original);
  });

  it('finishes the cleanup after a crash, without ever touching a file in use', async () => {
    await zip('a.zip', [main(1, await jpg('red'))]);
    await importAll();
    const [used] = files('media');
    await app.close();
    writeFileSync(media('leftover.mp4'), 'x');
    writeFileSync(media('unknown.mp4'), 'x');
    const db = openDb(join(temp.dir, 'library', 'memories.db'));
    db.planCleanup('media/leftover.mp4');
    db.planCleanup(`media/${used}`);
    db.close();
    await start(true);
    await expect.poll(() => files('media').sort()).toEqual([used, 'unknown.mp4'].sort());
  });

  it('retries, then reports a failure while keeping the original', async () => {
    await zip('a.zip', [main(1, video('libx265'), '2024-01-01 10:00:00', 'mp4')]);
    await importAll();
    const [name] = files('media');
    await app.close();
    const good = readFileSync(media(name!));
    writeFileSync(media(name!), 'damaged');
    await start(true);
    await expect.poll(state, { timeout: 10_000 }).toEqual(['failed']);
    expect(files('media')).toEqual([name]);
    writeFileSync(media(name!), good);
    await api('POST', '/api/conversion/retry');
    await expect.poll(state, { timeout: 10_000 }).toEqual(['done']);
  });
});
