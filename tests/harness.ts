// Starts the app on a temporary library, one per test.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect } from 'vitest';
import { createApp, type PublicMemory } from '../server/app.ts';
import type { ImportReport } from '../server/import/extract.ts';
import type { PickRequest } from '../server/pickFolder.ts';
import { tempDir, writeZip, type FakeFile } from './fixtures.ts';

type Server = Awaited<ReturnType<typeof createApp>>;
export const host = '127.0.0.1:4321';
export let temp: ReturnType<typeof tempDir>;
export let app: Server['app'];
let importFinished: Server['importFinished'];

/** What the user picks in the folder dialog. */
export const picked: { folder: string | null; request: PickRequest | null } = { folder: null, request: null };

/** The files the app asked the Explorer to show. */
export const revealed: string[] = [];

export async function start(convert = false) {
  ({ app, importFinished } = await createApp({
    library: join(temp.dir, 'library'), defaultFolder: temp.dir, port: 4321, convert, retryDelay: 10, pickFolder: async (request) => { picked.request = request; return picked.folder; },
    reveal: async (file) => { revealed.push(file); },
  }));
}
export const zip = (name: string, files: FakeFile[]) => writeZip(join(temp.dir, name), files);
export async function api<T>(method: 'GET' | 'POST', url: string, payload?: object) {
  const response = await app.inject({ method, url, headers: { host }, ...(payload ? { payload } : {}) });
  return { status: response.statusCode, body: response.json() as T };
}
export async function importAll(zips?: string[], restore?: number[]) {
  expect((await api('POST', '/api/import', { zips, restore })).status).toBe(202);
  await importFinished();
  const { body } = await api<{ import: { report: ImportReport | null; error: string | null } }>('GET', '/api/state');
  expect(body.import.error).toBeNull();
  return body.import.report!;
}
export const list = async () => (await api<PublicMemory[]>('GET', '/api/memories')).body;
export const files = (folder: string) => readdirSync(join(temp.dir, 'library', folder));

export function useApp() {
  beforeEach(async () => { temp = tempDir(); revealed.length = 0; await start(); });
  afterEach(async () => { await app.close(); temp.remove(); });
}
