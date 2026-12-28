// The local API used by the interface.
import { existsSync } from 'node:fs';
import { constants, copyFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply } from 'fastify';
import { openDb, type Db, type Memory } from './db.ts';
import { UserError, userMessage } from './errors.ts';
import { applyPreferences, countPending, isPreference, readPreferences } from './preferences.ts';
import { classify } from './import/dedupe.ts';
import { describeDeleted, findDeleted, importScan, summarize, type ImportReport, type Progress } from './import/extract.ts';
import { missingByDay } from './import/match.ts';
import { Previews } from './import/preview.ts';
import type { Origin } from './import/folders.ts';
import { knownParts, listZips, scanZips, summarizeZip } from './import/scan.ts';
import { clearTemp, lockLibrary, openLibrary, removeFiles } from './library.ts';
import { Converter } from './media/convert.ts';
import { mergePhoto } from './media/thumbs.ts';
import { pickFolder, type PickFolder, type PickRequest } from './pickFolder.ts';
import { placeName } from './places.ts';
import { reveal, type Reveal } from './reveal.ts';
import type { Updater } from './updates.ts';

export interface Options { library: string; web?: string; defaultFolder: string; port: number; convert?: boolean; retryDelay?: number; pickFolder?: PickFolder; reveal?: Reveal; updater?: Updater; changeLibrary?: () => Promise<boolean> }

interface ImportState { running: boolean; progress: Progress | null; report: ImportReport | null; error: string | null }

const publicMemory = (m: Memory) => ({
  id: m.id, type: m.kind, date: m.takenAt, lat: m.lat, lon: m.lon, uncertainPlace: m.gpsUncertain === 1,
  hasOverlay: m.overlayFile !== null, width: m.width, height: m.height, duration: m.duration,
  hasAudio: m.hasAudio === 1, conversion: m.convertState,
});
export type PublicMemory = ReturnType<typeof publicMemory>;

/** "2024-01-31_18-05-09": the date of a memory, in the time zone of the PC, as a file name. */
function fileDate(takenAt: string) {
  const d = new Date(takenAt);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;
}

export async function createApp(options: Options) {
  const library = openLibrary(options.library);
  const unlock = lockLibrary(library);
  let db: Db;
  try {
    await clearTemp(library);
    db = openDb(library.database);
  } catch (error) {
    unlock();
    throw error;
  }
  const converter = new Converter(db, library, options.retryDelay);
  const previews = new Previews(library);
  const state: ImportState = { running: false, progress: null, report: null, error: null };
  let importing: Promise<void> | null = null;
  let picking: AbortController | null = null;
  /** The last answer about duplicates, as it was before. Forgotten once something else may contradict it. */
  let lastAnswer: { review: number; before: { id: number; status: Memory['status'] }[] } | null = null;
  const importFolder = () => db.setting('importFolder') ?? options.defaultFolder;
  applyPreferences(db); // in case the app was killed right after an import

  const app = Fastify({ bodyLimit: 1_000_000, forceCloseConnections: true });

  // Only the local interface may talk to the server: a website open in another tab must not read anything.
  const hosts = new Set([`127.0.0.1:${options.port}`, `localhost:${options.port}`]);
  app.addHook('onRequest', async (request, reply) => {
    const { host, origin } = request.headers;
    const site = request.headers['sec-fetch-site'];
    const foreignOrigin = origin !== undefined && ![...hosts].some((h) => origin === `http://${h}`);
    const foreignSite = site === 'cross-site' && request.headers['sec-fetch-mode'] !== 'navigate';
    if (!host || !hosts.has(host) || foreignOrigin || foreignSite) return reply.code(403).send({ error: 'Accès refusé' });
    reply.header('Cross-Origin-Resource-Policy', 'same-origin').header('X-Frame-Options', 'DENY');
  });
  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    const status = error.statusCode ?? 500;
    const fallback = status >= 500 ? 'Une erreur inattendue est survenue.' : 'Cette demande n’est pas valide.';
    return reply.code(status).send({ error: userMessage(error, fallback) });
  });
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'Cette adresse n’existe pas.' }));

  await app.register(fastifyStatic, {
    root: options.web && existsSync(options.web) ? options.web : library.thumbs,
    serve: Boolean(options.web && existsSync(options.web)),
  });

  async function selectedZips(body: { zips?: unknown }) {
    const available = await listZips(importFolder()).catch(() => {
      throw new UserError('Ce dossier est introuvable.');
    });
    const wanted = Array.isArray(body.zips) ? new Set(body.zips) : null;
    const zips = wanted ? available.filter((zip) => wanted.has(zip.name)) : available;
    if (!zips.length) throw new UserError('Aucun zip ni dossier dézippé à lire ici.');
    return zips;
  }
  const readIds = (value: unknown) => (Array.isArray(value) ? value.filter((id): id is number => Number.isSafeInteger(id)) : []);
  const memoryOr404 = (id: string) => {
    const memory = db.memory(Number(id));
    if (!memory || memory.status === 'deleted') throw new UserError('Ce média est introuvable.', 404);
    return memory;
  };

  app.get('/api/state', async () => ({
    importFolder: importFolder(), library: library.root, import: state, ...db.counts(),
    preferences: readPreferences(db), pendingDuplicates: countPending(db),
    desktop: options.updater ? { version: options.updater.version, update: options.updater.status() } : null,
  }));
  app.post('/api/update', async () => {
    if (!options.updater) throw new UserError('Cette version ne se met pas à jour toute seule.');
    if (state.running) throw new UserError('Un import est en cours. Attends qu’il soit terminé.');
    options.updater.install();
    return { ok: true };
  });
  let changing = false;
  app.post('/api/library-folder', async () => {
    if (!options.changeLibrary) throw new UserError('Le dossier ne se change que dans l’application installée.');
    if (state.running) throw new UserError('Un import est en cours. Attends qu’il soit terminé.');
    if (changing) throw new UserError('La fenêtre est déjà ouverte : regarde derrière les autres fenêtres.');
    changing = true;
    try {
      return { changed: await options.changeLibrary() };
    } finally {
      changing = false;
    }
  });
  /** Opens the folder dialog on this PC. Answers once the user has chosen or cancelled. */
  async function askFolder(request: PickRequest) {
    if (picking) throw new UserError('La fenêtre est déjà ouverte : regarde derrière les autres fenêtres.');
    picking = new AbortController();
    try {
      return await (options.pickFolder ?? pickFolder)(request, picking.signal);
    } finally {
      picking = null;
    }
  }
  app.post('/api/import-folder', async () => {
    const folder = await askFolder({ purpose: 'zips', start: importFolder() });
    if (folder) db.saveSetting('importFolder', folder);
    return { folder };
  });
  app.get('/api/zips', async () => {
    const zips = await listZips(importFolder()).catch(() => { throw new UserError('Ce dossier est introuvable. Choisis-en un autre.'); });
    const isKnown = knownParts(db.sources());
    return Promise.all(zips.map((zip) => summarizeZip(zip, isKnown)));
  });

  app.post<{ Body: { zips?: unknown } }>('/api/analyze', async (request) => {
    const scan = await scanZips(await selectedZips(request.body), db.history());
    try {
      const verdicts = classify(scan.memories, db.sources());
      const deleted = findDeleted(verdicts, db);
      previews.reset(deleted);
      return { ...summarize(scan, verdicts, db), deleted: describeDeleted(deleted, db), ignored: scan.unknown };
    } finally {
      scan.close();
    }
  });

  app.post<{ Body: { zips?: unknown; restore?: unknown } }>('/api/import', async (request, reply) => {
    if (state.running) throw new UserError('Un import est déjà en cours.');
    if (changing) throw new UserError('Termine d’abord le changement de dossier.');
    Object.assign(state, { running: true, progress: null, report: null, error: null } satisfies ImportState);
    lastAnswer = null;
    let zips: Origin[];
    try {
      zips = await selectedZips(request.body);
    } catch (error) {
      state.running = false;
      throw error;
    }
    const restore = readIds(request.body.restore);
    importing = (async () => {
      try {
        const scan = await scanZips(zips, db.history());
        try {
          state.report = await importScan(scan, db, library, restore, (progress) => { state.progress = progress; });
          applyPreferences(db);
        } finally {
          scan.close();
        }
      } catch (error) {
        state.error = userMessage(error, 'L’import s’est arrêté à cause d’une erreur. Relance-le : il reprendra où il en était.');
      } finally {
        state.running = false;
        previews.reset();
        if (options.convert !== false) converter.start();
      }
    })();
    return reply.code(202).send({ ok: true });
  });

  app.get('/api/missing', async () => missingByDay(db.sources(), db.history()));
  app.get('/api/memories', async () => db.memories('active').map(publicMemory));
  app.get<{ Params: { id: string } }>('/api/memories/:id', async (request) => publicMemory(memoryOr404(request.params.id)));
  app.get<{ Params: { id: string } }>('/api/memories/:id/place', async (request) => {
    const { lat, lon } = memoryOr404(request.params.id);
    return { place: lat === null || lon === null ? null : placeName(lat, lon) };
  });
  app.get<{ Params: { id: string } }>('/api/memories/:id/duplicates', async (request) =>
    db.activeDuplicates(memoryOr404(request.params.id).id).map(publicMemory));
  app.post<{ Params: { id: string } }>('/api/memories/:id/prioritize', async (request) => {
    const memory = memoryOr404(request.params.id);
    if (memory.convertState === 'pending' && options.convert !== false) converter.prioritize(memory.id);
    return publicMemory(memory);
  });
  app.post<{ Body: { ids?: unknown } }>('/api/memories/delete', async (request) => {
    const ids = readIds(request.body?.ids);
    if (!ids.length) throw new UserError('Aucun média à supprimer.');
    lastAnswer = null;
    const files = db.deleteMemories(ids);
    converter.cancel(ids);
    await removeFiles(files, db, library);
    return { ok: true };
  });
  app.post('/api/conversion/retry', async () => {
    db.retryFailedConversions();
    if (options.convert !== false) converter.start();
    return { ok: true };
  });

  app.post<{ Body: { name?: unknown; value?: unknown } }>('/api/preferences', async (request) => {
    const { name, value } = request.body ?? {};
    if (!isPreference(name, value)) throw new UserError('Préférence inconnue.');
    db.saveSetting(name as string, value as string);
    // During an import, the preference is applied at the end.
    return { settled: state.running ? 0 : applyPreferences(db) };
  });

  app.get('/api/duplicates', async () => db.openReviews().map((review) => ({
    id: review.id, reason: review.reason, memories: db.reviewMemories(review.id).map(publicMemory),
  })));
  app.post<{ Params: { id: string }; Body: { keep?: unknown } }>('/api/duplicates/:id', async (request) => {
    const id = Number(request.params.id);
    if (!db.openReviews().some((r) => r.id === id)) throw new UserError('Ce doublon a déjà été traité.');
    const members = db.reviewMemories(id);
    const keep = Array.isArray(request.body?.keep) ? new Set(request.body.keep) : new Set();
    if (!members.some((m) => keep.has(m.id))) throw new UserError('Il faut garder au moins une version.');
    lastAnswer = { review: id, before: members.map((m) => ({ id: m.id, status: m.status })) };
    db.transaction(() => {
      for (const m of members) db.setStatus(m.id, keep.has(m.id) ? 'active' : 'discarded');
      db.resolveReview(id);
    });
    return { ok: true };
  });
  app.post('/api/duplicates/undo', async () => {
    if (!lastAnswer) throw new UserError('Ce choix ne peut plus être annulé.');
    const { review, before } = lastAnswer;
    lastAnswer = null;
    db.transaction(() => {
      for (const { id, status } of before) db.setStatus(id, status);
      db.reopenReview(review);
    });
    return { ok: true };
  });
  app.get('/api/discarded', async () => db.memories('discarded').map(publicMemory));
  app.post<{ Body: { ids?: unknown } }>('/api/discarded/restore', async (request) => {
    const ids = readIds(request.body?.ids);
    if (!ids.length) throw new UserError('Aucun média à restaurer.');
    lastAnswer = null;
    db.transaction(() => ids.forEach((id) => { if (db.memory(id)?.status === 'discarded') db.setStatus(id, 'active'); }));
    return { ok: true };
  });

  const send = (reply: FastifyReply, file: string | null, root: string) =>
    file ? reply.sendFile(file, root, { cacheControl: false }) : reply.code(404).send({ error: 'Fichier absent' });
  type ById = { Params: { id: string } };
  app.get<ById>('/files/media/:id', (request, reply) => send(reply, memoryOr404(request.params.id).mainFile, library.media));
  app.get<ById>('/files/overlay/:id', (request, reply) => send(reply, memoryOr404(request.params.id).overlayFile, library.overlays));
  app.get<ById>('/files/thumb/:id', (request, reply) => send(reply, memoryOr404(request.params.id).thumbFile, library.thumbs));

  /** Asks where to put a copy, named after its date. `texts` lays the texts and drawings on a photo. */
  app.post<ById & { Body: { texts?: unknown } }>('/api/memories/:id/save', async (request) => {
    memoryOr404(request.params.id);
    const folder = await askFolder({ purpose: 'save' });
    if (!folder) return { folder: null };
    const memory = memoryOr404(request.params.id); // it may have changed while the dialog was open
    const media = join(library.media, memory.mainFile);
    const merge = request.body?.texts === true && memory.kind === 'photo' && memory.overlayFile !== null;
    const merged = merge ? await mergePhoto(media, join(library.overlays, memory.overlayFile!)) : null;
    const extension = merged ? '.jpg' : extname(memory.mainFile);
    // Never replaces a file: "(2)", "(3)"... are added to the name when it is taken.
    for (let n = 1; ; n++) {
      const file = join(folder, `${fileDate(memory.takenAt)}${n > 1 ? ` (${n})` : ''}${extension}`);
      try {
        await (merged ? writeFile(file, merged, { flag: 'wx' }) : copyFile(media, file, constants.COPYFILE_EXCL));
        return { folder };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw new UserError(userMessage(error, 'Impossible d’enregistrer dans ce dossier. Choisis-en un autre.'));
      }
    }
  });
  app.post<ById>('/api/memories/:id/reveal', async (request) => {
    await (options.reveal ?? reveal)(join(library.media, memoryOr404(request.params.id).mainFile));
    return { ok: true };
  });

  app.get<ById>('/files/deleted/:id', async (request, reply) => {
    const thumb = await previews.get(Number(request.params.id));
    if (!thumb) return send(reply, null, library.temp);
    return reply.type('image/webp').header('Cache-Control', 'no-store').send(thumb);
  });

  app.addHook('onClose', async () => {
    picking?.abort();
    await converter.stop();
    db.close();
    unlock();
  });
  if (options.convert !== false) converter.start();
  return { app, importFinished: async () => { await importing; }, isImporting: () => state.running };
}
