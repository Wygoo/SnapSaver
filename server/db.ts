// The whole database lives here: a single SQLite file, and all of the project's SQL.
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { UserError } from './errors.ts';

export type Kind = 'photo' | 'video';
/** Why two memories may be duplicates. */
export type Reason = 'same_image' | 'same_id' | 'same_time';
export type Decision = 'imported' | 'merged';

/** A file seen in an export (the "registry"). Size and CRC come from the zip directory. */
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
  /** A deleted memory keeps its row, without files, so that a new import recognises it. */
  status: 'active' | 'discarded' | 'deleted';
  mainFile: string;
  mainSha: string;
  overlayFile: string | null;
  overlaySha: string | null;
  thumbFile: string | null;
  width: number;
  height: number;
  duration: number | null;
  hasAudio: number;
  convertState: 'not_needed' | 'pending' | 'done' | 'failed';
  convertError: string | null;
}
export type NewMemory = Omit<Memory, 'id' | 'status' | 'convertError'>;

export interface HistoryRow { takenAt: string; kind: Kind; lat: number | null; lon: number | null }

/** Version 1 of the database. Never edit it: libraries already exist. Add a migration instead. */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS memories (
  id           INTEGER PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('photo', 'video')),
  takenAt      TEXT NOT NULL,
  lat          REAL,
  lon          REAL,
  gpsUncertain INTEGER NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'discarded', 'deleted')),
  mainFile     TEXT NOT NULL,
  mainSha      TEXT NOT NULL,
  overlayFile  TEXT,
  overlaySha   TEXT,
  thumbFile    TEXT,
  width        INTEGER NOT NULL,
  height       INTEGER NOT NULL,
  duration     REAL,
  hasAudio     INTEGER NOT NULL DEFAULT 0,
  convertState TEXT NOT NULL CHECK (convertState IN ('not_needed', 'pending', 'done', 'failed')),
  convertError TEXT
);
CREATE INDEX IF NOT EXISTS memories_date ON memories (status, takenAt);
CREATE INDEX IF NOT EXISTS memories_conversion ON memories (convertState);

-- The registry: every file already seen, so that it is never processed again.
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
CREATE UNIQUE INDEX IF NOT EXISTS sources_identity ON sources
  (date, uuid, mainSize, mainCrc, IFNULL(overlaySize, -1), IFNULL(overlayCrc, -1));

-- Doubtful duplicates the user has to settle.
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

-- Snapchat's official list (memories_history.json), to know what is missing.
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

-- Files to remove, relative to the library. Written down before acting, so that the cleanup survives a crash.
CREATE TABLE IF NOT EXISTS cleanup (file TEXT PRIMARY KEY);`;

/**
 * Changes made to the schema since version 1, oldest first. Only ever add to the end.
 * A new library goes through all of them too, so there is a single way to reach the latest version.
 */
const MIGRATIONS: string[] = [];

/** Brings the database to the latest version, all or nothing, after a copy of it when it already holds something. */
function migrate(sql: DatabaseSync, path: string, migrations: string[]) {
  const { user_version: found } = sql.prepare('PRAGMA user_version').get() as { user_version: number };
  const latest = migrations.length + 1;
  if (found > latest) throw new UserError('Cette bibliothèque vient d’une version plus récente de l’application. Mets l’application à jour.');
  if (found === latest) return;
  // Version 0 is either a new file or a library made before versions existed.
  const exists = sql.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'memories'`).get() !== undefined;
  if (exists && latest > 1) {
    const backup = `${path}.v${Math.max(found, 1)}.bak`;
    rmSync(backup, { force: true });
    sql.prepare('VACUUM INTO ?').run(backup);
  }
  sql.exec('BEGIN IMMEDIATE');
  try {
    if (found === 0) sql.exec(SCHEMA);
    for (const step of migrations.slice(Math.max(found, 1) - 1)) sql.exec(step);
    sql.exec(`PRAGMA user_version = ${latest}; COMMIT`);
  } catch (error) {
    sql.exec('ROLLBACK');
    throw error;
  }
}

/** Files are recorded relative to the library, always with a forward slash. */
export const mediaPath = (file: string) => `media/${file}`;

export type Db = ReturnType<typeof openDb>;

export function openDb(path: string, migrations = MIGRATIONS) {
  const sql = new DatabaseSync(path);
  sql.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  try {
    migrate(sql, path, migrations);
  } catch (error) {
    sql.close();
    throw error;
  }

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

  const planCleanup = (file: string) => run('INSERT OR IGNORE INTO cleanup VALUES (?)', file);
  const cleanupDone = (file: string) => run('DELETE FROM cleanup WHERE file = ?', file);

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
      addSource(source, Number(lastInsertRowid), 'imported');
      return Number(lastInsertRowid);
    },
    memory: (id: number) => get<Memory>('SELECT * FROM memories WHERE id = ?', id),
    memories: (status: Memory['status']) =>
      all<Memory>('SELECT * FROM memories WHERE status = ? ORDER BY takenAt DESC, id DESC', status),
    setStatus: (id: number, status: Memory['status']) => run('UPDATE memories SET status = ? WHERE id = ?', status, id),
    /** Marks memories as deleted and returns their files, already recorded for cleanup. */
    deleteMemories: (ids: number[]) => transaction(() => {
      const files: string[] = [];
      for (const id of ids) {
        const m = get<Memory>(`SELECT * FROM memories WHERE id = ? AND status != 'deleted'`, id);
        if (!m) continue;
        run(`UPDATE memories SET status = 'deleted', convertState = 'not_needed', convertError = NULL WHERE id = ?`, id);
        run('DELETE FROM reviewItems WHERE memoryId = ? AND reviewId IN (SELECT id FROM reviews WHERE resolved = 0)', id);
        files.push(mediaPath(m.mainFile));
        if (m.overlayFile) files.push(`overlays/${m.overlayFile}`);
        if (m.thumbFile) files.push(`thumbs/${m.thumbFile}`);
      }
      files.forEach(planCleanup);
      // A group with a single version left is no longer a question.
      run(`UPDATE reviews SET resolved = 1 WHERE resolved = 0
           AND (SELECT COUNT(*) FROM reviewItems WHERE reviewId = reviews.id) < 2`);
      return files;
    }),
    /** Brings a deleted memory back with new files. Its date and place never left. */
    undelete: (id: number, m: Omit<NewMemory, 'kind' | 'takenAt' | 'lat' | 'lon' | 'gpsUncertain'>) =>
      run(`UPDATE memories SET status = 'active', mainFile = ?, overlayFile = ?, thumbFile = ?, width = ?, height = ?,
             duration = ?, hasAudio = ?, convertState = ? WHERE id = ? AND status = 'deleted'`,
        m.mainFile, m.overlayFile, m.thumbFile, m.width, m.height, m.duration, m.hasAudio, m.convertState, id),
    /** Versions in the gallery that duplicate this memory: same image, or once compared together. */
    activeDuplicates: (id: number) =>
      all<Memory>(`SELECT * FROM memories WHERE status = 'active' AND id != ?1 AND (
                     mainSha = (SELECT mainSha FROM memories WHERE id = ?1)
                     OR id IN (SELECT memoryId FROM reviewItems WHERE reviewId IN (SELECT reviewId FROM reviewItems WHERE memoryId = ?1)))
                   ORDER BY takenAt, id`, id),
    /** An older identical copy gives its date and place to the memory that is kept. */
    keepOldest: (id: number, h: HistoryRow, gpsUncertain: number) =>
      run('UPDATE memories SET takenAt = ?, lat = ?, lon = ?, gpsUncertain = ? WHERE id = ? AND takenAt > ?',
        h.takenAt, h.lat, h.lon, gpsUncertain, id, h.takenAt),

    /** Puts memories in one group to settle, joining the open groups they already belong to. */
    addReview(reason: Reason, memoryIds: number[]) {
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
    openReviews: () => all<{ id: number; reason: Reason }>('SELECT id, reason FROM reviews WHERE resolved = 0 ORDER BY id'),
    reviewMemories: (reviewId: number) =>
      all<Memory>(`SELECT m.* FROM memories m JOIN reviewItems i ON i.memoryId = m.id
                   WHERE i.reviewId = ? ORDER BY m.takenAt, m.id`, reviewId),
    removeFromReview: (reviewId: number, memoryId: number) =>
      run('DELETE FROM reviewItems WHERE reviewId = ? AND memoryId = ?', reviewId, memoryId),
    resolveReview: (id: number) => run('UPDATE reviews SET resolved = 1 WHERE id = ?', id),
    reopenReview: (id: number) => run('UPDATE reviews SET resolved = 0 WHERE id = ?', id),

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
      all<Memory>(`SELECT * FROM memories WHERE convertState = 'pending' ORDER BY status, takenAt DESC`),
    /** Swaps the original for the converted version in a single operation, unless the memory was deleted meanwhile. */
    conversionDone: (id: number, mainFile: string) => transaction(() => {
      const original = get<Memory>(`SELECT * FROM memories WHERE id = ? AND convertState = 'pending'`, id);
      if (!original) return;
      planCleanup(mediaPath(original.mainFile));
      run(`UPDATE memories SET mainFile = ?, convertState = 'done', convertError = NULL WHERE id = ?`, mainFile, id);
      cleanupDone(mediaPath(mainFile));
    }),
    planCleanup,
    cleanupDone,
    /** Never returns a file that a memory still uses. */
    filesToClean: () =>
      all<{ file: string }>(`
        SELECT file FROM cleanup WHERE file NOT IN (
          SELECT 'media/' || mainFile FROM memories WHERE status != 'deleted'
          UNION ALL SELECT 'overlays/' || overlayFile FROM memories WHERE status != 'deleted' AND overlayFile IS NOT NULL
          UNION ALL SELECT 'thumbs/' || thumbFile FROM memories WHERE status != 'deleted' AND thumbFile IS NOT NULL
        )`).map((r) => r.file),

    setting: (name: string) => get<{ value: string }>('SELECT value FROM settings WHERE name = ?', name)?.value ?? null,
    saveSetting: (name: string, value: string) => run('INSERT OR REPLACE INTO settings VALUES (?, ?)', name, value),
    conversionFailed: (id: number, error: string) =>
      run(`UPDATE memories SET convertState = 'failed', convertError = ? WHERE id = ? AND convertState = 'pending'`, error, id),
    retryFailedConversions: () =>
      run(`UPDATE memories SET convertState = 'pending', convertError = NULL WHERE convertState = 'failed'`),

    counts: () => ({
      active: get<{ n: number }>(`SELECT COUNT(*) n FROM memories WHERE status = 'active'`)!.n,
      hidden: get<{ n: number }>(`SELECT COUNT(*) n FROM memories WHERE status = 'discarded'`)!.n,
      merged: get<{ n: number }>(`SELECT COUNT(*) n FROM sources WHERE decision = 'merged'`)!.n,
      sources: get<{ n: number }>('SELECT COUNT(*) n FROM sources')!.n,
      reviews: get<{ n: number }>('SELECT COUNT(*) n FROM reviews WHERE resolved = 0')!.n,
      conversion: Object.fromEntries(
        all<{ convertState: string; n: number }>('SELECT convertState, COUNT(*) n FROM memories GROUP BY convertState')
          .map((r) => [r.convertState, r.n])) as Partial<Record<Memory['convertState'], number>>,
    }),
  };
}
