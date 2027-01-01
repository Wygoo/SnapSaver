import { expect, it } from 'vitest';
import { findFlashbacks } from '../web/flashbacks.ts';

// Local times, as the user reads them on the PC.
const at = (year: number, month: number, day: number, hour = 12, minute = 0) => ({ date: new Date(year, month - 1, day, hour, minute).toISOString() });

it('groups the same day of earlier years, most recent year first, each day in order', () => {
  const [evening, morning, old] = [at(2026, 6, 15, 21), at(2026, 6, 15, 8), at(2021, 6, 15)];
  expect(findFlashbacks([evening, morning, old], new Date(2027, 5, 15))).toEqual([
    { years: 1, items: [morning, evening] },
    { years: 6, items: [old] },
  ]);
});
it('ignores today, the days around and the other months', () => {
  const others = [at(2027, 6, 15), at(2026, 6, 14, 23, 59), at(2026, 6, 16, 0, 0), at(2026, 5, 15), at(2028, 6, 15)];
  expect(findFlashbacks(others, new Date(2027, 5, 15))).toEqual([]);
});
it('uses the local day just after midnight on New Year', () => {
  const party = at(2024, 1, 1, 0, 5);
  expect(findFlashbacks([party, at(2023, 12, 31, 23, 55)], new Date(2027, 0, 1))).toEqual([{ years: 3, items: [party] }]);
});
it('shows a 29 February only on a 29 February', () => {
  const leap = at(2024, 2, 29);
  expect(findFlashbacks([leap], new Date(2027, 1, 28))).toEqual([]);
  expect(findFlashbacks([leap], new Date(2027, 2, 1))).toEqual([]);
  expect(findFlashbacks([leap], new Date(2028, 1, 29))).toEqual([{ years: 4, items: [leap] }]);
});
