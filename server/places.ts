// Names the town nearest to a position. The list is local (GeoNames): positions never leave the PC.
import { createRequire } from 'node:module';
import { FRENCH_REGIONS } from './regionNames.ts';

interface City { name: string; lat: string; lng: string; country: string; admin1: string }

const CELL = 0.5; // degrees
const MAX_KM = 50;
const KM_PER_DEGREE = 111.2;
const countries = new Intl.DisplayNames('fr', { type: 'region' });

const cellKey = (row: number, column: number) => `${row}/${column}`;
const COLUMNS = 360 / CELL;
const wrap = (column: number) => ((column % COLUMNS) + COLUMNS) % COLUMNS;
const rowOf = (lat: number) => Math.floor((lat + 90) / CELL);
const columnOf = (lon: number) => Math.floor((lon + 180) / CELL);

let index: { grid: Map<string, City[]>; regions: Map<string, string> } | null = null;

/** Loaded on first use only: the list is large and most sessions never need it at startup. */
function load() {
  const require = createRequire(import.meta.url);
  const grid = new Map<string, City[]>();
  for (const city of require('cities.json') as City[]) {
    const key = cellKey(rowOf(Number(city.lat)), wrap(columnOf(Number(city.lng))));
    const cell = grid.get(key);
    if (cell) cell.push(city);
    else grid.set(key, [city]);
  }
  const regions = (require('cities.json/admin1') as { code: string; name: string }[]).map((r) => [r.code, r.name] as const);
  return { grid, regions: new Map(regions) };
}

/** "Town, region, country", or null far from any known town. */
export function placeName(lat: number, lon: number): string | null {
  const { grid, regions } = (index ??= load());
  const shrink = Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const rows = Math.ceil(MAX_KM / KM_PER_DEGREE / CELL);
  const columns = Math.min(COLUMNS / 2, Math.ceil(MAX_KM / (KM_PER_DEGREE * shrink) / CELL));
  let best: City | null = null;
  let bestKm = MAX_KM;
  for (let r = rowOf(lat) - rows; r <= rowOf(lat) + rows; r++) {
    for (let c = columnOf(lon) - columns; c <= columnOf(lon) + columns; c++) {
      for (const city of grid.get(cellKey(r, wrap(c))) ?? []) {
        const turn = Math.abs(Number(city.lng) - lon);
        const km = KM_PER_DEGREE * Math.hypot(Number(city.lat) - lat, Math.min(turn, 360 - turn) * shrink);
        if (km < bestKm) [best, bestKm] = [city, km];
      }
    }
  }
  if (!best) return null;
  const code = `${best.country}.${best.admin1}`;
  const parts = [best.name, FRENCH_REGIONS[code] ?? regions.get(code), countries.of(best.country)];
  return [...new Set(parts.filter(Boolean))].join(', ');
}
