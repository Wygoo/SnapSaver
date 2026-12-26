import { describe, expect, it } from 'vitest';
import type { HistoryRow, Source, StoredSource } from '../server/db.ts';
import { classify } from '../server/import/dedupe.ts';
import { matchHistory, missingByDay } from '../server/import/match.ts';
import { dosTime, parseHistory } from '../server/import/scan.ts';

const source = (over: Partial<Source> = {}): Source => ({
  date: '2024-01-01', uuid: 'a', kind: 'photo', fileTime: '2024-01-01T10:00:00Z',
  mainSize: 100, mainCrc: 1, overlaySize: 10, overlayCrc: 2, ...over,
});
const stored = (over: Partial<Source> = {}, memoryId = 1): StoredSource => ({ ...source(over), memoryId, decision: 'imported' });
const verdict = (item: Source, registry: StoredSource[], others: Source[] = []) => classify([item, ...others], registry).get(item)!;

describe('sorting a new export', () => {
  it('case 1: ignores a file already known', () => {
    expect(verdict(source(), [stored()])).toEqual({ type: 'known', of: { memoryId: 1 } });
  });
  it('case 2: recognises the same content under another identity', () => {
    expect(verdict(source({ uuid: 'b' }), [stored()])).toEqual({ type: 'identical', of: { memoryId: 1 }, mustHash: false });
    expect(verdict(source({ uuid: 'b', fileTime: '2024-02-01T10:00:00Z' }), [stored()])).toMatchObject({ type: 'identical', mustHash: true });
  });
  it('case 3: asks when texts differ, or when an id changes content', () => {
    expect(verdict(source({ uuid: 'b', overlayCrc: 9 }), [stored()])).toMatchObject({ type: 'doubtful', with: [{ memoryId: 1 }] });
    expect(verdict(source({ uuid: 'b', overlaySize: null, overlayCrc: null }), [stored()])).toMatchObject({ type: 'doubtful' });
    expect(verdict(source({ mainCrc: 9 }), [stored()])).toMatchObject({ type: 'doubtful', with: [{ memoryId: 1 }] });
  });
  it('case 4: asks when a memory absent from the new export was taken at the same moment', () => {
    const other = source({ uuid: 'b', mainCrc: 9 });
    expect(verdict(other, [stored()])).toMatchObject({ type: 'doubtful', with: [{ memoryId: 1 }] });
    // If the old one is still there, they are simply two memories of the same second.
    expect(verdict(other, [stored()], [source()])).toEqual({ type: 'new' });
  });
  it('case 5: everything else is new', () => {
    expect(verdict(source({ uuid: 'b', mainCrc: 9, fileTime: '2024-03-01T10:00:00Z' }), [stored()])).toEqual({ type: 'new' });
  });
  it('keeps the oldest of two identical copies in one import', () => {
    const late = source({ date: '2024-05-01', fileTime: '2024-05-01T10:00:00Z' });
    const early = source();
    const result = classify([late, early], []);
    expect(result.get(early)).toEqual({ type: 'new' });
    expect(result.get(late)).toEqual({ type: 'identical', of: { item: early }, mustHash: false });
  });
});

describe('dates and places', () => {
  const row = (takenAt: string, lat: number | null = null): HistoryRow => ({ takenAt, kind: 'photo', lat, lon: lat });

  it('reads the zip time without any time zone shift', () => {
    expect(dosTime(((2024 - 1980) << 9) | (7 << 5) | 14, (23 << 11) | (59 << 5) | 29)).toBe('2024-07-14T23:59:58Z');
  });
  it('reads the Snapchat list, including negative or missing places', () => {
    const text = JSON.stringify({ 'Saved Media': [
      { Date: '2024-01-01 10:00:01 UTC', 'Media Type': 'Video', Location: 'Latitude, Longitude: 45.5, -1.25' },
      { Date: '2024-01-02 10:00:00 UTC', 'Media Type': 'Image', Location: 'Latitude, Longitude: 0.0, 0.0' },
    ] });
    expect(parseHistory(text)).toEqual([
      { takenAt: '2024-01-01T10:00:01Z', kind: 'video', lat: 45.5, lon: -1.25 },
      { takenAt: '2024-01-02T10:00:00Z', kind: 'photo', lat: null, lon: null },
    ]);
  });
  it('recovers the exact second despite the zip rounding', () => {
    const item = source();
    expect(matchHistory([item], [row('2024-01-01T10:00:01Z', 45)]).get(item)).toEqual({ row: row('2024-01-01T10:00:01Z', 45), gpsUncertain: 0 });
  });
  it('flags an uncertain place only when positions differ', () => {
    const [a, b] = [source(), source({ uuid: 'b' })];
    const different = matchHistory([a, b], [row('2024-01-01T10:00:00Z', 45), row('2024-01-01T10:00:01Z', 46)]);
    expect([different.get(a)!.gpsUncertain, different.get(b)!.row.lat]).toEqual([1, 46]);
    const same = matchHistory([a, b], [row('2024-01-01T10:00:00Z', 45), row('2024-01-01T10:00:01Z', 45)]);
    expect(same.get(a)!.gpsUncertain).toBe(0);
  });
  it('counts what is missing, day by day', () => {
    expect(missingByDay([source()], [row('2024-01-01T10:00:01Z'), row('2024-01-01T10:00:00Z'), row('2024-01-03T08:00:00Z')]))
      .toEqual([{ day: '2024-01-01', count: 1 }, { day: '2024-01-03', count: 1 }]);
  });
});
