import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PublicMemory } from '../server/app.ts';
import { jpg, main, over, overlay } from './fixtures.ts';
import { api, app, importAll, list, start, temp, useApp, zip } from './harness.ts';

useApp();

describe('preference with or without texts', () => {
  const day = (n: number) => `2024-01-0${n} 10:00:00`;
  const reviews = async () => (await api<unknown[]>('GET', '/api/duplicates')).body.length;
  const choose = async (textVariants: string) => api<{ settled: number }>('POST', '/api/preferences', { name: 'textVariants', value: textVariants });
  beforeEach(async () => {
    const [red, green] = await Promise.all([jpg('red'), jpg('green')]);
    await zip('a.zip', [
      main(1, red, day(1)), main(2, red, day(2)), over(2, await overlay('blue'), day(2)),
      // Two different texts: never settled by this preference.
      main(3, green, day(3)), over(3, await overlay('blue'), day(3)), main(4, green, day(4)), over(4, await overlay('white'), day(4)),
    ]);
  });

  it('asks until something is chosen, then settles pending duplicates', async () => {
    await importAll();
    expect((await api('GET', '/api/state')).body).toMatchObject({
      preferences: { textVariants: null, differentTexts: null, deletedMemories: null }, reviews: 2, pendingDuplicates: { textVariants: 1, differentTexts: 1 },
    });
    expect((await choose('ask')).body.settled).toBe(0);
    expect((await choose('nonsense')).status).toBe(400);
    expect((await choose('with')).body.settled).toBe(1);
    expect((await list()).map((m) => m.hasOverlay)).toEqual([true, true, true]);
    expect(await reviews()).toBe(1);
    expect((await api<PublicMemory[]>('GET', '/api/discarded')).body).toHaveLength(1);
  });

  it('applies by itself to later imports', async () => {
    await choose('without');
    await importAll();
    expect((await list()).map((m) => m.hasOverlay)).toEqual([true, true, false]);
    expect(await reviews()).toBe(1);
  });

  it('with three versions, discards the one without text but leaves the choice between the two texts', async () => {
    const red = await jpg('red');
    await zip('b.zip', [main(5, red, day(5)), over(5, await overlay('white'), day(5))]);
    await importAll();
    expect((await choose('with')).body.settled).toBe(0);
    expect(await reviews()).toBe(2);
    expect((await list()).every((m) => m.hasOverlay)).toBe(true);
  });
});

describe('preference for different texts', () => {
  const settle = (name: string, value: string) => api<{ settled: number }>('POST', '/api/preferences', { name, value });
  const days = async () => (await list()).map((m) => m.date.slice(8, 10));
  const versions = async (...numbers: number[]) => {
    const red = await jpg('red');
    const colors = ['blue', 'white', 'green', 'black'];
    const parts = await Promise.all(numbers.map(async (n) => {
      const time = `2024-01-0${n} 10:00:00`;
      return [main(n, red, time), over(n, await overlay(colors[n - 1]!), time)];
    }));
    return parts.flat();
  };

  it('treats them as duplicates and applies each answer', async () => {
    for (const [value, expected] of [['newest', ['02']], ['oldest', ['01']], ['both', ['02', '01']]] as const) {
      await zip('a.zip', await versions(1, 2));
      await importAll();
      expect((await api('GET', '/api/state')).body).toMatchObject({ reviews: 1, pendingDuplicates: { textVariants: 0, differentTexts: 1 } });
      expect((await settle('differentTexts', 'ask')).body.settled).toBe(0);
      expect((await settle('differentTexts', value)).body.settled).toBe(1);
      expect(await days()).toEqual(expected);
      expect((await api('GET', '/api/duplicates')).body).toEqual([]);
      await app.close();
      rmSync(join(temp.dir, 'library'), { recursive: true });
      await start();
    }
    expect((await settle('differentTexts', 'with')).status).toBe(400);
    expect((await settle('toString', 'ask')).status).toBe(400);
  });

  it('combines with the other preference, and never brings back a discarded version', async () => {
    await settle('textVariants', 'with');
    await settle('differentTexts', 'newest');
    await zip('a.zip', [...await versions(1, 2), main(3, await jpg('red'), '2024-01-03 10:00:00')]);
    await importAll();
    expect(await days()).toEqual(['02']);
    await settle('differentTexts', 'both');
    await zip('b.zip', await versions(4));
    await importAll();
    expect(await days()).toEqual(['04', '02']);
  });
});
