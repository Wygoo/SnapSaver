// Relie chaque fichier à la liste officielle de Snapchat pour retrouver la seconde exacte et le lieu.
import type { HistoryRow, Kind, Source } from '../db.ts';

export interface Match { row: HistoryRow; gpsUncertain: number }

/** Les heures des zips sont arrondies à 2 s : on arrondit la liste de la même façon. */
export function slot(takenAt: string, kind: Kind) {
  const seconds = Number(takenAt.slice(17, 19));
  return `${takenAt.slice(0, 17)}${String(seconds - (seconds % 2)).padStart(2, '0')}Z/${kind}`;
}

function groupBySlot<T>(items: T[], key: (item: T) => string) {
  const map = new Map<string, T[]>();
  for (const item of items) map.set(key(item), [...(map.get(key(item)) ?? []), item]);
  return map;
}

export function matchHistory<T extends Source>(memories: T[], history: HistoryRow[]): Map<T, Match> {
  const rowsBySlot = groupBySlot(history, (r) => slot(r.takenAt, r.kind));
  const result = new Map<T, Match>();
  for (const [key, group] of groupBySlot(memories, (m) => slot(m.fileTime, m.kind))) {
    const rows = rowsBySlot.get(key) ?? [];
    const samePlace = rows.every((r) => r.lat === rows[0]!.lat && r.lon === rows[0]!.lon);
    group.forEach((memory, i) => {
      const row = rows[Math.min(i, rows.length - 1)];
      result.set(memory, row
        ? { row, gpsUncertain: samePlace ? 0 : 1 }
        : { row: { takenAt: memory.fileTime, kind: memory.kind, lat: null, lon: null }, gpsUncertain: 0 });
    });
  }
  return result;
}

/** Ce que Snapchat liste mais qu'aucun zip importé ne contient, par jour. */
export function missingByDay(sources: Source[], history: HistoryRow[]) {
  const have = groupBySlot(sources, (s) => slot(s.fileTime, s.kind));
  const days = new Map<string, number>();
  for (const [key, rows] of groupBySlot(history, (r) => slot(r.takenAt, r.kind))) {
    const missing = rows.length - (have.get(key)?.length ?? 0);
    if (missing > 0) days.set(key.slice(0, 10), (days.get(key.slice(0, 10)) ?? 0) + missing);
  }
  return [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, count]) => ({ day, count }));
}
