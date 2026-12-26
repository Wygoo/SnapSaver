import { beforeEach, describe, expect, it } from 'vitest';
import type { PublicMemory } from '../server/app.ts';
import { jpg, main, over, overlay } from './fixtures.ts';
import { api, importAll, list, zip, useApp } from './harness.ts';

useApp();

describe('preference with or without texts', () => {
  const day = (n: number) => `2024-01-0${n} 10:00:00`;
  const reviews = async () => (await api<unknown[]>('GET', '/api/duplicates')).body.length;
  const choose = async (textVariants: string) => api<{ settled: number }>('POST', '/api/preferences', { textVariants });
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
    expect((await api('GET', '/api/state')).body).toMatchObject({ preference: null, reviews: 2, textVariants: 1 });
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
