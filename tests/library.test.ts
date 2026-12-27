import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { jpg, main } from './fixtures.ts';
import { api, app, importAll, list, start, temp, useApp, zip } from './harness.ts';

useApp();
const database = () => join(temp.dir, 'library', 'memories.db');
const version = () => {
  const sql = new DatabaseSync(database());
  try { return (sql.prepare('PRAGMA user_version').get() as { user_version: number }).user_version; } finally { sql.close(); }
};
const setVersion = (n: number) => {
  const sql = new DatabaseSync(database());
  sql.exec(`PRAGMA user_version = ${n}`);
  sql.close();
};

describe('library versions', () => {
  it('adopts a library made before versions existed', async () => {
    await zip('a.zip', [main(1, await jpg('red'))]);
    await importAll();
    await app.close();
    setVersion(0);
    await start();
    expect(await list()).toHaveLength(1);
    expect(version()).toBe(1);
  });

  it('migrates once, after a backup', async () => {
    await zip('a.zip', [main(1, await jpg('red'))]);
    await importAll();
    await app.close();
    const steps = ['ALTER TABLE memories ADD COLUMN favourite INTEGER NOT NULL DEFAULT 0'];
    openDb(database(), steps).close();
    openDb(database(), steps).close();
    expect(version()).toBe(2);
    const backup = new DatabaseSync(`${database()}.v1.bak`, { readOnly: true });
    expect(backup.prepare('SELECT * FROM memories').all()).toHaveLength(1);
    expect(backup.prepare('SELECT * FROM memories').get()).not.toHaveProperty('favourite');
    backup.close();
    setVersion(1); // so that the app can be closed normally
    await start();
  });

  it('changes nothing when a migration fails', async () => {
    await app.close();
    expect(() => openDb(database(), ['CREATE TABLE extra (id INTEGER)', 'NOT SQL'])).toThrow();
    expect(version()).toBe(1);
    await start();
    expect((await api('GET', '/api/state')).status).toBe(200);
  });

  it('refuses a library from a newer version', async () => {
    await app.close();
    setVersion(99);
    await expect(start()).rejects.toThrow('plus récente');
    setVersion(1);
    await start();
  });
});

it('refuses to open the same library twice, then accepts once it is free', async () => {
  const again = () => createApp({ library: join(temp.dir, 'library'), defaultFolder: temp.dir, port: 4321, convert: false });
  await expect(again()).rejects.toThrow('déjà ouverte');
  await app.close();
  const second = await again();
  await second.app.close();
  await start();
  expect(existsSync(database())).toBe(true);
});
