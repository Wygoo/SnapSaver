// The local API used by the interface.
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply } from 'fastify';
import { openDb, type Memory } from './db.ts';
import { applyPreferences, countPending, isPreference, readPreferences } from './preferences.ts';
import { classify } from './import/dedupe.ts';
import { describeDeleted, findDeleted, importScan, summarize, type ImportReport, type Progress } from './import/extract.ts';
import { missingByDay } from './import/match.ts';
import { Previews } from './import/preview.ts';
import { knownParts, listZips, scanZips, summarizeZip } from './import/scan.ts';
import { clearTemp, openLibrary, removeFiles } from './library.ts';
import { Converter } from './media/convert.ts';
import { pickFolder, type PickFolder } from './pickFolder.ts';
import { placeName } from './places.ts';

export interface Options { library: string; web?: string; defaultFolder: string; port: number; convert?: boolean; retryDelay?: number; pickFolder?: PickFolder }

interface ImportState { running: boolean; progress: Progress | null; report: ImportReport | null; error: string | null }

const publicMemory = (m: Memory) => ({
  id: m.id, type: m.kind, date: m.takenAt, lat: m.lat, lon: m.lon, uncertainPlace: m.gpsUncertain === 1,
  hasOverlay: m.overlayFile !== null, width: m.width, height: m.height, duration: m.duration,
  hasAudio: m.hasAudio === 1, conversion: m.convertState,
});
export type PublicMemory = ReturnType<typeof publicMemory>;

class UserError extends Error { statusCode = 400; }

export async function createApp(options: Options) {
  const library = openLibrary(options.library);
  await clearTemp(library);
  const db = openDb(library.database);
  const converter = new Converter(db, library, options.retryDelay);
  const previews = new Previews(library);
  const state: ImportState = { running: false, progress: null, report: null, error: null };
  let importing: Promise<void> | null = null;
  let picking: AbortController | null = null;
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
    if (status >= 500) console.error(error);
    return reply.code(status).send({ error: error.message });
  });

  await app.register(fastifyStatic, {
    root: options.web && existsSync(options.web) ? options.web : library.thumbs,
    serve: Boolean(options.web && existsSync(options.web)),
  });

  async function selectedZips(body: { zips?: unknown }) {
    const available = await listZips(importFolder()).catch(() => {
      throw new UserError('Ce dossier est introuvable.');
    });
    const wanted = Array.isArray(body.zips) ? new Set(body.zips) : null;
    const zips = wanted ? available.filter((zip) => wanted.has(basename(zip))) : available;
    if (!zips.length) throw new UserError('Aucun zip à lire dans ce dossier.');
    return zips;
  }
  const readIds = (value: unknown) => (Array.isArray(value) ? value.filter((id): id is number => Number.isSafeInteger(id)) : []);
  const memoryOr404 = (id: string) => {
    const memory = db.memory(Number(id));
    if (!memory || memory.status === 'deleted') throw Object.assign(new Error('Memory introuvable'), { statusCode: 404 });
    return memory;
  };

  app.get('/api/state', async () => ({
    importFolder: importFolder(), library: library.root, import: state, ...db.counts(),
    preferences: readPreferences(db), pendingDuplicates: countPending(db),
  }));
  /** Opens the Windows dialog on this PC. Answers once the user has chosen or cancelled. */
  app.post('/api/import-folder', async () => {
    if (picking) throw new UserError('La fenêtre est déjà ouverte : regarde derrière les autres fenêtres.');
    picking = new AbortController();
    try {
      const folder = await (options.pickFolder ?? pickFolder)(importFolder(), picking.signal);
      if (folder) db.saveSetting('importFolder', folder);
      return { folder };
    } finally {
      picking = null;
    }
  });
  app.get('/api/zips', async () => {
    const zips = await listZips(importFolder()).catch(() => { throw new UserError('Ce dossier est introuvable. Choisis-en un autre.'); });
    const isKnown = knownParts(db.sources());
    return Promise.all(zips.map((zip) => summarizeZip(zip, isKnown)));
  });

  app.post<{ Body: { zips?: unknown } }>('/api/analyze', async (request) => {
    const scan = await scanZips(await selectedZips(request.body)).catch((e: Error) => { throw new UserError(e.message); });
    try {
      const verdicts = classify(scan.memories, db.sources());
      const deleted = findDeleted(verdicts, db);
      await previews.reset(deleted);
      return { ...summarize(scan, verdicts, db), deleted: describeDeleted(deleted, db), ignored: scan.unknown };
    } finally {
      scan.close();
    }
  });

  app.post<{ Body: { zips?: unknown; restore?: unknown } }>('/api/import', async (request, reply) => {
    if (state.running) throw new UserError('Un import est déjà en cours.');
    Object.assign(state, { running: true, progress: null, report: null, error: null } satisfies ImportState);
    let zips: string[];
    try {
      zips = await selectedZips(request.body);
    } catch (error) {
      state.running = false;
      throw error;
    }
    const restore = readIds(request.body.restore);
    importing = (async () => {
      try {
        const scan = await scanZips(zips);
        try {
          state.report = await importScan(scan, db, library, restore, (progress) => { state.progress = progress; });
          applyPreferences(db);
        } finally {
          scan.close();
        }
      } catch (error) {
        state.error = (error as Error).message;
      } finally {
        state.running = false;
        await previews.reset().catch(() => {});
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
    db.transaction(() => {
      for (const m of members) db.setStatus(m.id, keep.has(m.id) ? 'active' : 'discarded');
      db.resolveReview(id);
    });
    return { ok: true };
  });
  app.get('/api/discarded', async () => db.memories('discarded').map(publicMemory));
  app.post<{ Body: { ids?: unknown } }>('/api/discarded/restore', async (request) => {
    const ids = readIds(request.body?.ids);
    if (!ids.length) throw new UserError('Aucun média à restaurer.');
    db.transaction(() => ids.forEach((id) => { if (db.memory(id)?.status === 'discarded') db.setStatus(id, 'active'); }));
    return { ok: true };
  });

  const send = (reply: FastifyReply, file: string | null, root: string) =>
    file ? reply.sendFile(file, root, { cacheControl: false }) : reply.code(404).send({ error: 'Fichier absent' });
  type ById = { Params: { id: string } };
  app.get<ById>('/files/media/:id', (request, reply) => send(reply, memoryOr404(request.params.id).mainFile, library.media));
  app.get<ById>('/files/overlay/:id', (request, reply) => send(reply, memoryOr404(request.params.id).overlayFile, library.overlays));
  app.get<ById>('/files/thumb/:id', (request, reply) => send(reply, memoryOr404(request.params.id).thumbFile, library.thumbs));

  app.get<ById>('/files/deleted/:id', async (request, reply) =>
    send(reply, await (previews.get(Number(request.params.id)) ?? null), library.temp));

  app.addHook('onClose', async () => {
    picking?.abort();
    await converter.stop();
    db.close();
  });
  if (options.convert !== false) converter.start();
  return { app, importFinished: async () => { await importing; } };
}
