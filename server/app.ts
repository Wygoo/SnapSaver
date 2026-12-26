// L'API locale utilisée par l'interface.
import { existsSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply } from 'fastify';
import { openDb, type Memory } from './db.ts';
import { applyPreference, countTextVariants, isPreference, type Preference } from './doublons.ts';
import { classify } from './import/dedupe.ts';
import { importScan, summarize, type ImportReport, type Progress } from './import/extract.ts';
import { missingByDay } from './import/match.ts';
import { listZips, scanZips } from './import/scan.ts';
import { clearTemp, openLibrary } from './library.ts';
import { Converter } from './media/convert.ts';

export interface Options { library: string; web?: string; defaultFolder: string; port: number; convert?: boolean; retryDelay?: number }

interface ImportState { enCours: boolean; progres: Progress | null; rapport: ImportReport | null; erreur: string | null }

const publicMemory = (m: Memory) => ({
  id: m.id, type: m.kind, date: m.takenAt, lat: m.lat, lon: m.lon, lieuIncertain: m.gpsUncertain === 1,
  calque: m.overlayFile !== null, largeur: m.width, hauteur: m.height, duree: m.duration,
  son: m.hasAudio === 1, conversion: m.convertState,
});
export type PublicMemory = ReturnType<typeof publicMemory>;

class UserError extends Error { statusCode = 400; }

export async function createApp(options: Options) {
  const library = openLibrary(options.library);
  await clearTemp(library);
  const db = openDb(library.database);
  const converter = new Converter(db, library, options.retryDelay);
  const state: ImportState = { enCours: false, progres: null, rapport: null, erreur: null };
  let importing: Promise<void> | null = null;
  applyPreference(db); // au cas où l'app aurait été coupée juste après un import

  const app = Fastify({ bodyLimit: 1_000_000, forceCloseConnections: true });

  // Seule l'interface locale peut parler au serveur : un site web ouvert à côté ne doit rien pouvoir lire.
  const hosts = new Set([`127.0.0.1:${options.port}`, `localhost:${options.port}`]);
  app.addHook('onRequest', async (request, reply) => {
    const { host, origin } = request.headers;
    const site = request.headers['sec-fetch-site'];
    const foreignOrigin = origin !== undefined && ![...hosts].some((h) => origin === `http://${h}`);
    const foreignSite = site === 'cross-site' && request.headers['sec-fetch-mode'] !== 'navigate';
    if (!host || !hosts.has(host) || foreignOrigin || foreignSite) return reply.code(403).send({ erreur: 'Accès refusé' });
    reply.header('Cross-Origin-Resource-Policy', 'same-origin').header('X-Frame-Options', 'DENY');
  });
  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) console.error(error);
    return reply.code(status).send({ erreur: error.message });
  });

  await app.register(fastifyStatic, {
    root: options.web && existsSync(options.web) ? options.web : library.miniatures,
    serve: Boolean(options.web && existsSync(options.web)),
  });

  async function selectedZips(body: { dossier?: unknown; zips?: unknown }) {
    if (typeof body?.dossier !== 'string' || !body.dossier.trim()) throw new UserError('Indique le dossier qui contient tes zips.');
    const available = await listZips(resolve(body.dossier.trim())).catch(() => {
      throw new UserError('Ce dossier est introuvable.');
    });
    const wanted = Array.isArray(body.zips) ? new Set(body.zips) : null;
    const zips = wanted ? available.filter((zip) => wanted.has(basename(zip))) : available;
    if (!zips.length) throw new UserError('Aucun zip à lire dans ce dossier.');
    return zips;
  }
  const memoryOr404 = (id: string) => {
    const memory = db.memory(Number(id));
    if (!memory) throw Object.assign(new Error('Memory introuvable'), { statusCode: 404 });
    return memory;
  };

  app.get('/api/etat', async () => ({
    dossierParDefaut: options.defaultFolder, bibliotheque: library.root, import: state, ...db.counts(),
    preference: db.setting('doublonsTexte') as Preference | null, doublonsTexte: countTextVariants(db),
  }));
  app.get<{ Querystring: { dossier?: string } }>('/api/zips', async (request) =>
    (await selectedZips({ dossier: request.query.dossier })).map((zip) => basename(zip)));

  app.post<{ Body: { dossier?: unknown; zips?: unknown } }>('/api/analyse', async (request) => {
    const scan = await scanZips(await selectedZips(request.body)).catch((e: Error) => { throw new UserError(e.message); });
    try {
      return { ...summarize(scan, classify(scan.memories, db.sources())), ignores: scan.unknown };
    } finally {
      scan.close();
    }
  });

  app.post<{ Body: { dossier?: unknown; zips?: unknown } }>('/api/import', async (request, reply) => {
    if (state.enCours) throw new UserError('Un import est déjà en cours.');
    Object.assign(state, { enCours: true, progres: null, rapport: null, erreur: null } satisfies ImportState);
    let zips: string[];
    try {
      zips = await selectedZips(request.body);
    } catch (error) {
      state.enCours = false;
      throw error;
    }
    importing = (async () => {
      try {
        const scan = await scanZips(zips);
        try {
          state.rapport = await importScan(scan, db, library, (progres) => { state.progres = progres; });
          applyPreference(db);
        } finally {
          scan.close();
        }
      } catch (error) {
        state.erreur = (error as Error).message;
      } finally {
        state.enCours = false;
        if (options.convert !== false) converter.start();
      }
    })();
    return reply.code(202).send({ ok: true });
  });

  app.get('/api/manquantes', async () => missingByDay(db.sources(), db.history()));
  app.get('/api/memories', async () => db.memories('active').map(publicMemory));
  app.get<{ Params: { id: string } }>('/api/memories/:id', async (request) => publicMemory(memoryOr404(request.params.id)));
  app.post<{ Params: { id: string } }>('/api/memories/:id/prioriser', async (request) => {
    const memory = memoryOr404(request.params.id);
    if (memory.convertState === 'attente' && options.convert !== false) converter.prioritize(memory.id);
    return publicMemory(memory);
  });
  app.post('/api/conversion/reessayer', async () => {
    db.retryFailedConversions();
    if (options.convert !== false) converter.start();
    return { ok: true };
  });

  app.post<{ Body: { doublonsTexte?: unknown } }>('/api/preferences', async (request) => {
    const preference = request.body?.doublonsTexte;
    if (!isPreference(preference)) throw new UserError('Préférence inconnue.');
    db.saveSetting('doublonsTexte', preference);
    // Pendant un import, la préférence est appliquée à la fin.
    return { regles: state.enCours ? 0 : applyPreference(db) };
  });

  app.get('/api/doublons', async () => db.openReviews().map((review) => ({
    id: review.id, raison: review.reason, memories: db.reviewMemories(review.id).map(publicMemory),
  })));
  app.post<{ Params: { id: string }; Body: { garder?: unknown } }>('/api/doublons/:id', async (request) => {
    const id = Number(request.params.id);
    if (!db.openReviews().some((r) => r.id === id)) throw new UserError('Ce doublon a déjà été traité.');
    const members = db.reviewMemories(id);
    const keep = Array.isArray(request.body?.garder) ? new Set(request.body.garder) : new Set();
    if (!members.some((m) => keep.has(m.id))) throw new UserError('Il faut garder au moins une version.');
    db.transaction(() => {
      for (const m of members) db.setStatus(m.id, keep.has(m.id) ? 'active' : 'ecartee');
      db.resolveReview(id);
    });
    return { ok: true };
  });
  app.get('/api/ecartees', async () => db.memories('ecartee').map(publicMemory));
  app.post<{ Params: { id: string } }>('/api/ecartees/:id/restaurer', async (request) => {
    db.setStatus(memoryOr404(request.params.id).id, 'active');
    return { ok: true };
  });

  const send = (reply: FastifyReply, file: string | null, root: string) =>
    file ? reply.sendFile(file, root, { cacheControl: false }) : reply.code(404).send({ erreur: 'Fichier absent' });
  type ById = { Params: { id: string } };
  app.get<ById>('/fichiers/media/:id', (request, reply) => send(reply, memoryOr404(request.params.id).mainFile, library.medias));
  app.get<ById>('/fichiers/calque/:id', (request, reply) => send(reply, memoryOr404(request.params.id).overlayFile, library.calques));
  app.get<ById>('/fichiers/miniature/:id', (request, reply) => send(reply, memoryOr404(request.params.id).thumbFile, library.miniatures));

  app.addHook('onClose', async () => {
    await converter.stop();
    db.close();
  });
  if (options.convert !== false) converter.start();
  return { app, importFinished: async () => { await importing; } };
}
