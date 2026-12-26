import type { PublicMemory } from '../server/app.ts';
import type { Preference } from '../server/doublons.ts';
import type { ImportReport, Progress, Summary } from '../server/import/extract.ts';

export type { PublicMemory, ImportReport, Preference };
export type Analysis = Summary & { ignores: string[] };
export interface State {
  dossierParDefaut: string;
  bibliotheque: string;
  import: { enCours: boolean; progres: Progress | null; rapport: ImportReport | null; erreur: string | null };
  active: number;
  hidden: number;
  merged: number;
  sources: number;
  reviews: number;
  /** null tant que l'utilisateur n'a pas choisi. */
  preference: Preference | null;
  /** Doublons en attente qui opposent une version avec textes et une sans. */
  doublonsTexte: number;
  conversion: Partial<Record<PublicMemory['conversion'], number>>;
}
export interface Review { id: number; raison: string; memories: PublicMemory[] }

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init).catch(() => {
    throw new Error('L’application ne répond plus. Relance-la depuis le terminal.');
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.erreur ?? 'Erreur inattendue');
  return body as T;
}
export const get = <T>(url: string) => call<T>(url);
export const post = <T = { ok: true }>(url: string, body: object = {}) =>
  call<T>(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat('fr-FR', options);
  return (date: string) => formatter.format(new Date(date));
};
export const monthLabel = format({ month: 'long', year: 'numeric' });
export const fullDate = format({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const shortDate = format({ day: 'numeric', month: 'long', year: 'numeric' });
export const number = (n: number) => n.toLocaleString('fr-FR');
export const plural = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n > 1 ? many : one}`;
export const gigabytes = (bytes: number) => `${(bytes / 1e9).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go`;
export const clock = (seconds: number) => {
  const s = Math.max(1, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
