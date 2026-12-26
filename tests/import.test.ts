import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type PublicMemory } from '../server/app.ts';
import type { ImportReport } from '../server/import/extract.ts';
import { openDb } from '../server/db.ts';
import { probe } from '../server/media/ffmpeg.ts';
import { history, jpg, main, over, overlay, tempDir, video, writeZip, type FakeFile } from './fixtures.ts';

type Server = Awaited<ReturnType<typeof createApp>>;
const host = '127.0.0.1:4321';
let temp: ReturnType<typeof tempDir>;
let app: Server['app'];
let importFinished: Server['importFinished'];

async function start(convert = false) {
  ({ app, importFinished } = await createApp({
    library: join(temp.dir, 'bibliotheque'), defaultFolder: temp.dir, port: 4321, convert, retryDelay: 10,
  }));
}
const zip = (name: string, files: FakeFile[]) => writeZip(join(temp.dir, name), files);
async function api<T>(method: 'GET' | 'POST', url: string, payload?: object) {
  const response = await app.inject({ method, url, headers: { host }, ...(payload ? { payload } : {}) });
  return { status: response.statusCode, body: response.json() as T };
}
async function importAll(zips?: string[]) {
  expect((await api('POST', '/api/import', { dossier: temp.dir, zips })).status).toBe(202);
  await importFinished();
  const { body } = await api<{ import: { rapport: ImportReport | null; erreur: string | null } }>('GET', '/api/etat');
  expect(body.import.erreur).toBeNull();
  return body.import.rapport!;
}
const list = async () => (await api<PublicMemory[]>('GET', '/api/memories')).body;
const files = (folder: string) => readdirSync(join(temp.dir, 'bibliotheque', folder));

beforeEach(async () => { temp = tempDir(); await start(); });
afterEach(async () => { await app.close(); temp.remove(); });

describe('import', () => {
  it('réunit une photo et son calque répartis dans deux zips, et détecte le WebP nommé .png', async () => {
    await zip('mydata~1.zip', [main(1, await jpg('red')), history([['2024-01-01 10:00:01', 'Image', 45.1, 5.7], ['2024-02-02 08:00:00', 'Video']])]);
    await zip('mydata~1-2.zip', [over(1, await overlay('blue'))]);
    const before = statSync(join(temp.dir, 'mydata~1.zip'));
    expect(await importAll()).toMatchObject({ total: 1, nouvelles: 1, erreurs: [] });
    expect(await list()).toMatchObject([{ date: '2024-01-01T10:00:01Z', lat: 45.1, lon: 5.7, calque: true, largeur: 90, hauteur: 160 }]);
    expect(files('calques')[0]).toMatch(/\.webp$/);
    expect((await api('GET', '/api/manquantes')).body).toEqual([{ day: '2024-02-02', count: 1 }]);
    const after = statSync(join(temp.dir, 'mydata~1.zip'));
    expect([after.size, after.mtimeMs]).toEqual([before.size, before.mtimeMs]);
    const image = await app.inject({ url: '/fichiers/calque/1', headers: { host } });
    expect(image.headers['content-type']).toBe('image/webp');
  });

  it('fusionne les copies identiques et garde la date la plus ancienne', async () => {
    const red = await jpg('red');
    await zip('a.zip', [main(1, red, '2024-06-01 10:00:00'), main(2, red, '2024-01-01 10:00:00')]);
    expect(await importAll()).toMatchObject({ nouvelles: 1, identiques: 1, aVerifier: 0 });
    expect((await list()).map((m) => m.date)).toEqual(['2024-01-01T10:00:00Z']);
    expect(files('medias')).toHaveLength(1);
  });

  it('demande pour les doublons douteux, puis retient la réponse', async () => {
    const red = await jpg('red');
    await zip('a.zip', [main(1, red), main(2, red, '2024-01-02 10:00:00'), over(2, await overlay('blue'), '2024-01-02 10:00:00')]);
    expect(await importAll()).toMatchObject({ nouvelles: 1, aVerifier: 1 });
    expect(await list()).toHaveLength(2);
    const [review] = (await api<{ id: number; memories: PublicMemory[] }[]>('GET', '/api/doublons')).body;
    expect(review!.memories).toHaveLength(2);
    expect((await api('POST', `/api/doublons/${review!.id}`, { garder: [] })).status).toBe(400);
    const keep = review!.memories.find((m) => m.calque)!;
    expect((await api('POST', `/api/doublons/${review!.id}`, { garder: [keep.id] })).status).toBe(200);
    expect((await list()).map((m) => m.id)).toEqual([keep.id]);

    expect(await importAll()).toMatchObject({ connues: 2, nouvelles: 0, aVerifier: 0 });
    expect((await api('GET', '/api/doublons')).body).toEqual([]);
    const [hidden] = (await api<PublicMemory[]>('GET', '/api/ecartees')).body;
    await api('POST', `/api/ecartees/${hidden!.id}/restaurer`);
    expect(await list()).toHaveLength(2);
  });

  it('n’ajoute que les nouveautés d’un second export, sans rien supprimer', async () => {
    const [red, green, blue] = await Promise.all([jpg('red'), jpg('green'), jpg('blue')]);
    await zip('mydata~1.zip', [main(1, red), main(2, green, '2024-01-02 10:00:00')]);
    await importAll();
    const before = files('medias');
    await zip('mydata~2.zip', [main(2, green, '2024-01-02 10:00:00'), main(3, blue, '2024-01-03 10:00:00')]);
    expect((await api('POST', '/api/analyse', { dossier: temp.dir, zips: ['mydata~2.zip'] })).body)
      .toMatchObject({ total: 2, nouvelles: 1, connues: 1, aVerifier: 0 });
    expect(await importAll(['mydata~2.zip'])).toMatchObject({ nouvelles: 1, connues: 1 });
    expect(await list()).toHaveLength(3);
    expect(files('medias')).toEqual(expect.arrayContaining(before));
    expect(await importAll()).toMatchObject({ nouvelles: 0, identiques: 0, aVerifier: 0, octets: 0 });
    expect(files('medias')).toHaveLength(3);
  });

  it('reprend après une erreur ou une interruption', async () => {
    const good = await jpg('red');
    await zip('a.zip', [main(1, good), main(2, Buffer.from('pas une image'), '2024-01-02 10:00:00')]);
    const report = await importAll();
    expect(report.erreurs).toHaveLength(1);
    expect(files('temp')).toEqual([]);
    await app.close();
    writeFileSync(join(temp.dir, 'bibliotheque', 'temp', 'reste'), 'x');
    await zip('a.zip', [main(1, good), main(2, await jpg('blue'), '2024-01-02 10:00:00')]);
    await start();
    expect(files('temp')).toEqual([]);
    expect(await importAll()).toMatchObject({ connues: 1, nouvelles: 1, erreurs: [] });
    expect(await list()).toHaveLength(2);
  });

  it('refuse un zip abîmé avec un message clair', async () => {
    writeFileSync(join(temp.dir, 'casse.zip'), 'rien');
    const { status, body } = await api<{ erreur: string }>('POST', '/api/analyse', { dossier: temp.dir });
    expect(status).toBe(400);
    expect(body.erreur).toContain('casse.zip');
  });
});

describe('conversion', () => {
  it('convertit le HEVC en H.264, garde le son, et ne touche pas au H.264', async () => {
    const h264 = video('libx264');
    await zip('a.zip', [
      main(1, video('libx265'), '2024-01-01 10:00:00', 'mp4'),
      main(2, video('libx265', false, 'blue'), '2024-01-02 10:00:00', 'mp4'),
      main(3, h264, '2024-01-03 10:00:00', 'mp4'),
    ]);
    await importAll();
    expect((await list()).map((m) => [m.conversion, m.son])).toEqual([['inutile', true], ['attente', false], ['attente', true]]);
    await app.close();
    await start(true);
    await expect.poll(async () => (await list()).map((m) => m.conversion), { timeout: 20_000 }).toEqual(['inutile', 'faite', 'faite']);
    await expect.poll(() => files('medias').length).toBe(3);
    const infos = await Promise.all(files('medias').map((f) => probe(join(temp.dir, 'bibliotheque', 'medias', f))));
    expect(infos.map((i) => i.codec)).toEqual(['h264', 'h264', 'h264']);
    expect(infos.filter((i) => i.hasAudio)).toHaveLength(2);
    const untouched = files('medias').some((f) => readFileSync(join(temp.dir, 'bibliotheque', 'medias', f)).equals(h264));
    expect(untouched).toBe(true);
    const part = await app.inject({ url: '/fichiers/media/1', headers: { host, range: 'bytes=0-9' } });
    expect([part.statusCode, part.rawPayload.length]).toEqual([206, 10]);
  });
});

describe('interruptions pendant la conversion', () => {
  const state = async () => (await list()).map((m) => m.conversion);
  const media = (name: string) => join(temp.dir, 'bibliotheque', 'medias', name);

  it('reprend une conversion coupée par la fermeture, sans perdre l’original', async () => {
    await zip('a.zip', [main(1, video('libx265', true, 'red', 20), '2024-01-01 10:00:00', 'mp4')]);
    await importAll();
    const original = files('medias');
    await app.close();
    await start(true);
    await expect.poll(() => files('temp').length, { interval: 5, timeout: 10_000 }).toBe(1);
    await app.close();
    expect(files('medias')).toEqual(original);
    expect(files('temp')).toEqual([]);
    await start(true);
    await expect.poll(state, { timeout: 20_000 }).toEqual(['faite']);
    await expect.poll(() => files('medias').length).toBe(1);
    expect(files('medias')).not.toEqual(original);
  });

  it('finit le ménage après une coupure, sans jamais toucher à un fichier utilisé', async () => {
    await zip('a.zip', [main(1, await jpg('red'))]);
    await importAll();
    const [used] = files('medias');
    await app.close();
    writeFileSync(media('reste.mp4'), 'x');
    writeFileSync(media('inconnu.mp4'), 'x');
    const db = openDb(join(temp.dir, 'bibliotheque', 'memories.db'));
    db.planCleanup('reste.mp4');
    db.planCleanup(used!);
    db.close();
    await start(true);
    await expect.poll(() => files('medias').sort()).toEqual([used, 'inconnu.mp4'].sort());
  });

  it('réessaie, puis signale un échec en gardant l’original', async () => {
    await zip('a.zip', [main(1, video('libx265'), '2024-01-01 10:00:00', 'mp4')]);
    await importAll();
    const [name] = files('medias');
    await app.close();
    const good = readFileSync(media(name!));
    writeFileSync(media(name!), 'abîmé');
    await start(true);
    await expect.poll(state, { timeout: 10_000 }).toEqual(['echec']);
    expect(files('medias')).toEqual([name]);
    writeFileSync(media(name!), good);
    await api('POST', '/api/conversion/reessayer');
    await expect.poll(state, { timeout: 10_000 }).toEqual(['faite']);
  });
});

describe('préférence avec ou sans textes', () => {
  const day = (n: number) => `2024-01-0${n} 10:00:00`;
  const reviews = async () => (await api<unknown[]>('GET', '/api/doublons')).body.length;
  const choose = async (doublonsTexte: string) => api<{ regles: number }>('POST', '/api/preferences', { doublonsTexte });
  beforeEach(async () => {
    const [red, green] = await Promise.all([jpg('red'), jpg('green')]);
    await zip('a.zip', [
      main(1, red, day(1)), main(2, red, day(2)), over(2, await overlay('blue'), day(2)),
      // Deux textes différents : jamais réglé automatiquement.
      main(3, green, day(3)), over(3, await overlay('blue'), day(3)), main(4, green, day(4)), over(4, await overlay('white'), day(4)),
    ]);
  });

  it('demande tant que rien n’est choisi, puis règle les doublons en attente', async () => {
    await importAll();
    expect((await api('GET', '/api/etat')).body).toMatchObject({ preference: null, reviews: 2, doublonsTexte: 1 });
    expect((await choose('demander')).body.regles).toBe(0);
    expect((await choose('n’importe quoi')).status).toBe(400);
    expect((await choose('avec')).body.regles).toBe(1);
    expect((await list()).map((m) => m.calque)).toEqual([true, true, true]);
    expect(await reviews()).toBe(1);
    expect((await api<PublicMemory[]>('GET', '/api/ecartees')).body).toHaveLength(1);
  });

  it('s’applique toute seule aux imports suivants', async () => {
    await choose('sans');
    await importAll();
    expect((await list()).map((m) => m.calque)).toEqual([true, true, false]);
    expect(await reviews()).toBe(1);
  });

  it('avec trois versions, écarte celle sans texte mais laisse choisir entre les deux textes', async () => {
    const red = await jpg('red');
    await zip('b.zip', [main(5, red, day(5)), over(5, await overlay('white'), day(5))]);
    await importAll();
    expect((await choose('avec')).body.regles).toBe(0);
    expect(await reviews()).toBe(2);
    expect((await list()).every((m) => m.calque)).toBe(true);
  });
});

describe('protection du serveur local', () => {
  it('refuse les autres sites et les autres noms d’hôte', async () => {
    const status = async (headers: Record<string, string>) => (await app.inject({ url: '/api/memories', headers })).statusCode;
    expect(await status({ host })).toBe(200);
    expect(await status({ host: 'pirate.example' })).toBe(403);
    expect(await status({ host, origin: 'https://pirate.example' })).toBe(403);
    expect(await status({ host, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' })).toBe(403);
  });
});
