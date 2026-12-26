// Toute la base de données est ici : un seul fichier SQLite, et tout le SQL du projet.
import { DatabaseSync } from 'node:sqlite';

export type Kind = 'photo' | 'video';
export type Decision = 'importee' | 'fusionnee';

/** Un fichier vu dans un export (le « registre »). Taille et CRC viennent du sommaire du zip. */
export interface Source {
  date: string;
  uuid: string;
  kind: Kind;
  fileTime: string;
  mainSize: number;
  mainCrc: number;
  overlaySize: number | null;
  overlayCrc: number | null;
}
export interface StoredSource extends Source { memoryId: number; decision: Decision }

export interface Memory {
  id: number;
  kind: Kind;
  takenAt: string;
  lat: number | null;
  lon: number | null;
  gpsUncertain: number;
  status: 'active' | 'ecartee';
  mainFile: string;
  mainSha: string;
  overlayFile: string | null;
  overlaySha: string | null;
  thumbFile: string | null;
  width: number;
  height: number;
  duration: number | null;
  hasAudio: number;
  convertState: 'inutile' | 'attente' | 'faite' | 'echec';
  convertError: string | null;
}
export type NewMemory = Omit<Memory, 'id' | 'status' | 'convertError'>;

export interface HistoryRow { takenAt: string; kind: Kind; lat: number | null; lon: number | null }

const SCHEMA = `
CREATE TABLE IF NOT EXISTS memories (
  id           INTEGER PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('photo', 'video')),
  takenAt      TEXT NOT NULL,
  lat          REAL,
  lon          REAL,
  gpsUncertain INTEGER NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ecartee')),
  mainFile     TEXT NOT NULL,
  mainSha      TEXT NOT NULL,
  overlayFile  TEXT,
  overlaySha   TEXT,
  thumbFile    TEXT,
  width        INTEGER NOT NULL,
  height       INTEGER NOT NULL,
  duration     REAL,
  hasAudio     INTEGER NOT NULL DEFAULT 0,
  convertState TEXT NOT NULL CHECK (convertState IN ('inutile', 'attente', 'faite', 'echec')),
  convertError TEXT
);
CREATE INDEX IF NOT EXISTS memories_date ON memories (status, takenAt);
CREATE INDEX IF NOT EXISTS memories_conversion ON memories (convertState);

-- Le registre : chaque fichier déjà vu, pour ne jamais le retraiter.
CREATE TABLE IF NOT EXISTS sources (
  id          INTEGER PRIMARY KEY,
  memoryId    INTEGER NOT NULL REFERENCES memories (id),
  decision    TEXT NOT NULL,
  date        TEXT NOT NULL,
  uuid        TEXT NOT NULL,
  kind        TEXT NOT NULL,
  fileTime    TEXT NOT NULL,
  mainSize    INTEGER NOT NULL,
  mainCrc     INTEGER NOT NULL,
  overlaySize INTEGER,
  overlayCrc  INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS sources_identite ON sources
  (date, uuid, mainSize, mainCrc, IFNULL(overlaySize, -1), IFNULL(overlayCrc, -1));

-- Les doublons douteux que l'utilisateur doit trancher.
CREATE TABLE IF NOT EXISTS reviews (
  id       INTEGER PRIMARY KEY,
  reason   TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reviewItems (
  reviewId INTEGER NOT NULL REFERENCES reviews (id),
  memoryId INTEGER NOT NULL REFERENCES memories (id),
  PRIMARY KEY (reviewId, memoryId)
);

-- La liste officielle de Snapchat (memories_history.json), pour savoir ce qui manque.
CREATE TABLE IF NOT EXISTS history (
  takenAt TEXT NOT NULL,
  kind    TEXT NOT NULL,
  rank    INTEGER NOT NULL,
  lat     REAL,
  lon     REAL,
  PRIMARY KEY (takenAt, kind, rank)
);

CREATE TABLE IF NOT EXISTS settings (
  name  TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Fichiers vidéo à effacer. Noté avant d'agir, pour finir le ménage même après une coupure.
CREATE TABLE IF NOT EXISTS cleanup (file TEXT PRIMARY KEY);`;

export type Db = ReturnType<typeof openDb>;

export function openDb(path: string) {
  const sql = new DatabaseSync(path);
  sql.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  sql.exec(SCHEMA);

  const all = <T>(query: string, ...args: (string | number | null)[]) => sql.prepare(query).all(...args) as T[];
  const get = <T>(query: string, ...args: (string | number | null)[]) => sql.prepare(query).get(...args) as T | undefined;
  const run = (query: string, ...args: (string | number | null)[]) => sql.prepare(query).run(...args);

  function transaction<T>(work: () => T): T {
    sql.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      sql.exec('COMMIT');
      return result;
    } catch (error) {
      sql.exec('ROLLBACK');
      throw error;
    }
  }

  function addSource(source: Source, memoryId: number, decision: Decision) {
    run(
      `INSERT OR IGNORE INTO sources (memoryId, decision, date, uuid, kind, fileTime, mainSize, mainCrc, overlaySize, overlayCrc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      memoryId, decision, source.date, source.uuid, source.kind, source.fileTime,
      source.mainSize, source.mainCrc, source.overlaySize, source.overlayCrc,
    );
  }

  return {
    close: () => sql.close(),
    transaction,
    addSource,
    sources: () => all<StoredSource>('SELECT * FROM sources ORDER BY id'),

    addMemory(m: NewMemory, source: Source): number {
      const { lastInsertRowid } = run(
        `INSERT INTO memories (kind, takenAt, lat, lon, gpsUncertain, mainFile, mainSha, overlayFile, overlaySha,
                               thumbFile, width, height, duration, hasAudio, convertState)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        m.kind, m.takenAt, m.lat, m.lon, m.gpsUncertain, m.mainFile, m.mainSha, m.overlayFile, m.overlaySha,
        m.thumbFile, m.width, m.height, m.duration, m.hasAudio, m.convertState,
      );
      addSource(source, Number(lastInsertRowid), 'importee');
      return Number(lastInsertRowid);
    },
    memory: (id: number) => get<Memory>('SELECT * FROM memories WHERE id = ?', id),
    memories: (status: Memory['status']) =>
      all<Memory>('SELECT * FROM memories WHERE status = ? ORDER BY takenAt DESC, id DESC', status),
    setStatus: (id: number, status: Memory['status']) => run('UPDATE memories SET status = ? WHERE id = ?', status, id),
    /** Un doublon identique plus ancien donne sa date et son lieu à la memory conservée. */
    keepOldest: (id: number, h: HistoryRow, gpsUncertain: number) =>
      run('UPDATE memories SET takenAt = ?, lat = ?, lon = ?, gpsUncertain = ? WHERE id = ? AND takenAt > ?',
        h.takenAt, h.lat, h.lon, gpsUncertain, id, h.takenAt),

    /** Ajoute des memories à un même groupe à trancher, en rouvrant ou réunissant les groupes existants. */
    addReview(reason: string, memoryIds: number[]) {
      const marks = memoryIds.map(() => '?').join(', ');
      const open = all<{ id: number }>(
        `SELECT DISTINCT r.id FROM reviews r JOIN reviewItems i ON i.reviewId = r.id
         WHERE r.resolved = 0 AND i.memoryId IN (${marks})`, ...memoryIds);
      const reviewId = open[0]?.id ?? Number(run('INSERT INTO reviews (reason) VALUES (?)', reason).lastInsertRowid);
      for (const other of open.slice(1)) {
        run('INSERT OR IGNORE INTO reviewItems SELECT ?, memoryId FROM reviewItems WHERE reviewId = ?', reviewId, other.id);
        run('DELETE FROM reviewItems WHERE reviewId = ?', other.id);
        run('DELETE FROM reviews WHERE id = ?', other.id);
      }
      for (const id of memoryIds) run('INSERT OR IGNORE INTO reviewItems VALUES (?, ?)', reviewId, id);
    },
    openReviews: () => all<{ id: number; reason: string }>('SELECT id, reason FROM reviews WHERE resolved = 0 ORDER BY id'),
    reviewMemories: (reviewId: number) =>
      all<Memory>(`SELECT m.* FROM memories m JOIN reviewItems i ON i.memoryId = m.id
                   WHERE i.reviewId = ? ORDER BY m.takenAt, m.id`, reviewId),
    removeFromReview: (reviewId: number, memoryId: number) =>
      run('DELETE FROM reviewItems WHERE reviewId = ? AND memoryId = ?', reviewId, memoryId),
    resolveReview: (id: number) => run('UPDATE reviews SET resolved = 1 WHERE id = ?', id),

    saveHistory(rows: HistoryRow[]) {
      const seen = new Map<string, number>();
      for (const row of rows) {
        const key = row.takenAt + row.kind;
        const rank = seen.get(key) ?? 0;
        seen.set(key, rank + 1);
        run('INSERT OR REPLACE INTO history VALUES (?, ?, ?, ?, ?)', row.takenAt, row.kind, rank, row.lat, row.lon);
      }
    },
    history: () => all<HistoryRow>('SELECT takenAt, kind, lat, lon FROM history ORDER BY takenAt, rank'),

    pendingConversions: () =>
      all<Memory>(`SELECT * FROM memories WHERE convertState = 'attente' ORDER BY status, takenAt DESC`),
    /** Remplace l'original par la version convertie, en une seule opération. */
    conversionDone: (id: number, mainFile: string) => transaction(() => {
      run('INSERT OR IGNORE INTO cleanup SELECT mainFile FROM memories WHERE id = ?', id);
      run(`UPDATE memories SET mainFile = ?, convertState = 'faite', convertError = NULL WHERE id = ?`, mainFile, id);
      run('DELETE FROM cleanup WHERE file = ?', mainFile);
    }),
    planCleanup: (file: string) => run('INSERT OR IGNORE INTO cleanup VALUES (?)', file),
    cleanupDone: (file: string) => run('DELETE FROM cleanup WHERE file = ?', file),
    /** Ne propose jamais un fichier encore utilisé par une memory. */
    filesToClean: () =>
      all<{ file: string }>('SELECT file FROM cleanup WHERE file NOT IN (SELECT mainFile FROM memories)').map((r) => r.file),

    setting: (name: string) => get<{ value: string }>('SELECT value FROM settings WHERE name = ?', name)?.value ?? null,
    saveSetting: (name: string, value: string) => run('INSERT OR REPLACE INTO settings VALUES (?, ?)', name, value),
    conversionFailed: (id: number, error: string) =>
      run(`UPDATE memories SET convertState = 'echec', convertError = ? WHERE id = ?`, error, id),
    retryFailedConversions: () =>
      run(`UPDATE memories SET convertState = 'attente', convertError = NULL WHERE convertState = 'echec'`),

    counts: () => ({
      active: get<{ n: number }>(`SELECT COUNT(*) n FROM memories WHERE status = 'active'`)!.n,
      hidden: get<{ n: number }>(`SELECT COUNT(*) n FROM memories WHERE status = 'ecartee'`)!.n,
      merged: get<{ n: number }>(`SELECT COUNT(*) n FROM sources WHERE decision = 'fusionnee'`)!.n,
      sources: get<{ n: number }>('SELECT COUNT(*) n FROM sources')!.n,
      reviews: get<{ n: number }>('SELECT COUNT(*) n FROM reviews WHERE resolved = 0')!.n,
      conversion: Object.fromEntries(
        all<{ convertState: string; n: number }>('SELECT convertState, COUNT(*) n FROM memories GROUP BY convertState')
          .map((r) => [r.convertState, r.n])) as Partial<Record<Memory['convertState'], number>>,
    }),
  };
}
