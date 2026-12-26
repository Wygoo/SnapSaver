// Décide, à partir du seul sommaire des zips, ce qui est nouveau, déjà connu ou à trancher.
import type { Source, StoredSource } from '../db.ts';
import { slot } from './match.ts';

/** Une cible est soit une memory déjà en base, soit un fichier du même import. */
export type Target<T> = { memoryId: number } | { item: T };
export type Verdict<T> =
  | { type: 'connue' }
  | { type: 'identique'; of: Target<T>; mustHash: boolean }
  | { type: 'doute'; reason: string; with: Target<T>[] }
  | { type: 'nouvelle' };

const mainKey = (s: Source) => `${s.mainSize}/${s.mainCrc}`;
const contentKey = (s: Source) => `${mainKey(s)}/${s.overlaySize}/${s.overlayCrc}`;
const identityKey = (s: Source) => `${s.date}/${s.uuid}/${contentKey(s)}`;

export function classify<T extends Source>(items: T[], registry: StoredSource[]): Map<T, Verdict<T>> {
  interface Seen { source: Source; target: Target<T> }
  const identities = new Set<string>();
  const byContent = new Map<string, Seen>();
  const byMain = new Map<string, Seen[]>();
  const byUuid = new Map<string, Seen[]>();
  const push = (map: Map<string, Seen[]>, key: string, seen: Seen) => map.set(key, [...(map.get(key) ?? []), seen]);
  const remember = (source: Source, target: Target<T>) => {
    const seen = { source, target };
    identities.add(identityKey(source));
    if (!byContent.has(contentKey(source))) byContent.set(contentKey(source), seen);
    push(byMain, mainKey(source), seen);
    push(byUuid, source.uuid, seen);
  };
  for (const stored of registry) remember(stored, { memoryId: stored.memoryId });

  // Memories en base que ce nouvel export ne contient pas : Snapchat a pu les recompresser.
  const present = new Set(items.map(contentKey));
  const absent = new Map<string, Seen[]>();
  const stillThere = new Set(registry.filter((s) => present.has(contentKey(s))).map((s) => s.memoryId));
  for (const s of registry) {
    if (!stillThere.has(s.memoryId)) push(absent, slot(s.fileTime, s.kind), { source: s, target: { memoryId: s.memoryId } });
  }

  const unique = (list: Seen[]) => {
    const seen = new Set<unknown>();
    return list.map((s) => s.target).filter((t) => {
      const key = 'memoryId' in t ? t.memoryId : t.item;
      return seen.has(key) ? false : (seen.add(key), true);
    });
  };

  const verdicts = new Map<T, Verdict<T>>();
  // Du plus ancien au plus récent : la première version rencontrée est celle qu'on garde.
  for (const item of [...items].sort((a, b) => (a.fileTime < b.fileTime ? -1 : a.fileTime > b.fileTime ? 1 : 0))) {
    if (identities.has(identityKey(item))) {
      verdicts.set(item, { type: 'connue' });
      continue;
    }
    const same = byContent.get(contentKey(item));
    if (same) {
      // Même taille et même CRC, plus un autre point commun : inutile de relire le fichier.
      const confirmed = same.source.uuid === item.uuid || same.source.fileTime === item.fileTime;
      verdicts.set(item, { type: 'identique', of: same.target, mustHash: !confirmed });
      identities.add(identityKey(item));
      continue;
    }
    const sameMain = byMain.get(mainKey(item));
    const sameUuid = byUuid.get(item.uuid);
    const sameTime = absent.get(slot(item.fileTime, item.kind));
    if (sameMain) verdicts.set(item, { type: 'doute', reason: 'Même image, textes ou dessins différents', with: unique(sameMain) });
    else if (sameUuid) verdicts.set(item, { type: 'doute', reason: 'Même identifiant Snapchat, contenu différent', with: unique(sameUuid) });
    else if (sameTime) verdicts.set(item, { type: 'doute', reason: 'Prise au même instant, peut-être recompressée', with: unique(sameTime) });
    else verdicts.set(item, { type: 'nouvelle' });
    remember(item, { item });
  }
  return verdicts;
}
