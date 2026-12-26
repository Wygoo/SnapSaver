// Decides, from the zip directories alone, what is new, already known or doubtful.
import type { Reason, Source, StoredSource } from '../db.ts';
import { slot } from './match.ts';

/** A target is either a memory already in the database or a file of the same import. */
export type Target<T> = { memoryId: number } | { item: T };
export type Verdict<T> =
  | { type: 'known'; of: Target<T> }
  | { type: 'identical'; of: Target<T>; mustHash: boolean }
  | { type: 'doubtful'; reason: Reason; with: Target<T>[] }
  | { type: 'new' };

const mainKey = (s: Source) => `${s.mainSize}/${s.mainCrc}`;
const contentKey = (s: Source) => `${mainKey(s)}/${s.overlaySize}/${s.overlayCrc}`;
const identityKey = (s: Source) => `${s.date}/${s.uuid}/${contentKey(s)}`;

export function classify<T extends Source>(items: T[], registry: StoredSource[]): Map<T, Verdict<T>> {
  interface Seen { source: Source; target: Target<T> }
  const identities = new Map<string, Target<T>>();
  const byContent = new Map<string, Seen>();
  const byMain = new Map<string, Seen[]>();
  const byUuid = new Map<string, Seen[]>();
  const push = (map: Map<string, Seen[]>, key: string, seen: Seen) => map.set(key, [...(map.get(key) ?? []), seen]);
  const remember = (source: Source, target: Target<T>) => {
    const seen = { source, target };
    identities.set(identityKey(source), target);
    if (!byContent.has(contentKey(source))) byContent.set(contentKey(source), seen);
    push(byMain, mainKey(source), seen);
    push(byUuid, source.uuid, seen);
  };
  for (const stored of registry) remember(stored, { memoryId: stored.memoryId });

  // Stored memories that this new export does not contain: Snapchat may have recompressed them.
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
  // From oldest to newest: the first version met is the one we keep.
  for (const item of [...items].sort((a, b) => (a.fileTime < b.fileTime ? -1 : a.fileTime > b.fileTime ? 1 : 0))) {
    const known = identities.get(identityKey(item));
    if (known) {
      verdicts.set(item, { type: 'known', of: known });
      continue;
    }
    const same = byContent.get(contentKey(item));
    if (same) {
      // Same size and CRC, plus another common point: no need to read the file again.
      const confirmed = same.source.uuid === item.uuid || same.source.fileTime === item.fileTime;
      verdicts.set(item, { type: 'identical', of: same.target, mustHash: !confirmed });
      identities.set(identityKey(item), same.target);
      continue;
    }
    const sameMain = byMain.get(mainKey(item));
    const sameUuid = byUuid.get(item.uuid);
    const sameTime = absent.get(slot(item.fileTime, item.kind));
    if (sameMain) verdicts.set(item, { type: 'doubtful', reason: 'same_image', with: unique(sameMain) });
    else if (sameUuid) verdicts.set(item, { type: 'doubtful', reason: 'same_id', with: unique(sameUuid) });
    else if (sameTime) verdicts.set(item, { type: 'doubtful', reason: 'same_time', with: unique(sameTime) });
    else verdicts.set(item, { type: 'new' });
    remember(item, { item });
  }
  return verdicts;
}
