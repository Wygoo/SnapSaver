import { describe, expect, it } from 'vitest';
import type { HistoryRow, Source, StoredSource } from '../server/db.ts';
import { classify } from '../server/import/dedupe.ts';
import { matchHistory, missingByDay } from '../server/import/match.ts';
import { dosTime, parseHistory } from '../server/import/scan.ts';

const source = (over: Partial<Source> = {}): Source => ({
  date: '2024-01-01', uuid: 'a', kind: 'photo', fileTime: '2024-01-01T10:00:00Z',
  mainSize: 100, mainCrc: 1, overlaySize: 10, overlayCrc: 2, ...over,
});
const stored = (over: Partial<Source> = {}, memoryId = 1): StoredSource => ({ ...source(over), memoryId, decision: 'importee' });
const verdict = (item: Source, registry: StoredSource[], others: Source[] = []) => classify([item, ...others], registry).get(item)!;

describe('tri d’un nouvel export', () => {
  it('cas 1 : ignore un fichier déjà connu', () => {
    expect(verdict(source(), [stored()])).toEqual({ type: 'connue' });
  });
  it('cas 2 : reconnaît le même contenu sous une autre identité', () => {
    expect(verdict(source({ uuid: 'b' }), [stored()])).toEqual({ type: 'identique', of: { memoryId: 1 }, mustHash: false });
    expect(verdict(source({ uuid: 'b', fileTime: '2024-02-01T10:00:00Z' }), [stored()])).toMatchObject({ type: 'identique', mustHash: true });
  });
  it('cas 3 : demande quand les textes diffèrent, ou quand un identifiant change de contenu', () => {
    expect(verdict(source({ uuid: 'b', overlayCrc: 9 }), [stored()])).toMatchObject({ type: 'doute', with: [{ memoryId: 1 }] });
    expect(verdict(source({ uuid: 'b', overlaySize: null, overlayCrc: null }), [stored()])).toMatchObject({ type: 'doute' });
    expect(verdict(source({ mainCrc: 9 }), [stored()])).toMatchObject({ type: 'doute', with: [{ memoryId: 1 }] });
  });
  it('cas 4 : demande si une memory absente du nouvel export a été prise au même instant', () => {
    const other = source({ uuid: 'b', mainCrc: 9 });
    expect(verdict(other, [stored()])).toMatchObject({ type: 'doute', with: [{ memoryId: 1 }] });
    // Si l'ancienne est toujours là, ce sont simplement deux memories de la même seconde.
    expect(verdict(other, [stored()], [source()])).toEqual({ type: 'nouvelle' });
  });
  it('cas 5 : le reste est nouveau', () => {
    expect(verdict(source({ uuid: 'b', mainCrc: 9, fileTime: '2024-03-01T10:00:00Z' }), [stored()])).toEqual({ type: 'nouvelle' });
  });
  it('garde la plus ancienne de deux copies identiques d’un même import', () => {
    const late = source({ date: '2024-05-01', fileTime: '2024-05-01T10:00:00Z' });
    const early = source();
    const result = classify([late, early], []);
    expect(result.get(early)).toEqual({ type: 'nouvelle' });
    expect(result.get(late)).toEqual({ type: 'identique', of: { item: early }, mustHash: false });
  });
});

describe('dates et lieux', () => {
  const row = (takenAt: string, lat: number | null = null): HistoryRow => ({ takenAt, kind: 'photo', lat, lon: lat });

  it('lit l’heure du zip sans décalage horaire', () => {
    expect(dosTime(((2024 - 1980) << 9) | (7 << 5) | 14, (23 << 11) | (59 << 5) | 29)).toBe('2024-07-14T23:59:58Z');
  });
  it('lit la liste de Snapchat, y compris les lieux négatifs ou absents', () => {
    const text = JSON.stringify({ 'Saved Media': [
      { Date: '2024-01-01 10:00:01 UTC', 'Media Type': 'Video', Location: 'Latitude, Longitude: 45.5, -1.25' },
      { Date: '2024-01-02 10:00:00 UTC', 'Media Type': 'Image', Location: 'Latitude, Longitude: 0.0, 0.0' },
    ] });
    expect(parseHistory(text)).toEqual([
      { takenAt: '2024-01-01T10:00:01Z', kind: 'video', lat: 45.5, lon: -1.25 },
      { takenAt: '2024-01-02T10:00:00Z', kind: 'photo', lat: null, lon: null },
    ]);
  });
  it('retrouve la seconde exacte malgré l’arrondi du zip', () => {
    const item = source();
    expect(matchHistory([item], [row('2024-01-01T10:00:01Z', 45)]).get(item)).toEqual({ row: row('2024-01-01T10:00:01Z', 45), gpsUncertain: 0 });
  });
  it('signale un lieu incertain seulement quand les positions diffèrent', () => {
    const [a, b] = [source(), source({ uuid: 'b' })];
    const different = matchHistory([a, b], [row('2024-01-01T10:00:00Z', 45), row('2024-01-01T10:00:01Z', 46)]);
    expect([different.get(a)!.gpsUncertain, different.get(b)!.row.lat]).toEqual([1, 46]);
    const same = matchHistory([a, b], [row('2024-01-01T10:00:00Z', 45), row('2024-01-01T10:00:01Z', 45)]);
    expect(same.get(a)!.gpsUncertain).toBe(0);
  });
  it('compte ce qui manque, jour par jour', () => {
    expect(missingByDay([source()], [row('2024-01-01T10:00:01Z'), row('2024-01-01T10:00:00Z'), row('2024-01-03T08:00:00Z')]))
      .toEqual([{ day: '2024-01-01', count: 1 }, { day: '2024-01-03', count: 1 }]);
  });
});
