export interface Flashback<T> { years: number; items: T[] }

/** What was taken on the same day and month in earlier years, in the time zone of the PC. Most recent year first, each day in the order it was lived. */
export function findFlashbacks<T extends { date: string }>(memories: T[], today: Date): Flashback<T>[] {
  const groups = new Map<number, { time: number; item: T }[]>();
  for (const item of memories) {
    const date = new Date(item.date);
    const years = today.getFullYear() - date.getFullYear();
    if (years < 1 || date.getMonth() !== today.getMonth() || date.getDate() !== today.getDate()) continue;
    const group = groups.get(years) ?? [];
    groups.set(years, group);
    group.push({ time: date.getTime(), item });
  }
  return [...groups].sort(([a], [b]) => a - b)
    .map(([years, group]) => ({ years, items: group.sort((a, b) => a.time - b.time).map(({ item }) => item) }));
}
