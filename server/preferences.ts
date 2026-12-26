// The user's preferences, and the duplicates they settle automatically.
import type { Db, Memory } from './db.ts';

/** Each question the app can answer alone, with the possible answers. */
export const PREFERENCES = {
  /** The same image exists with and without texts or drawings. */
  textVariants: ['with', 'without', 'ask'],
  /** The same image exists with different texts or drawings. */
  differentTexts: ['newest', 'oldest', 'both', 'ask'],
  /** An import contains memories the user deleted. */
  deletedMemories: ['ignore', 'import', 'ask'],
} as const;
export type PreferenceName = keyof typeof PREFERENCES;
/** The preferences that settle duplicates. */
export type DuplicateKind = 'textVariants' | 'differentTexts';
export type Preference<N extends PreferenceName = PreferenceName> = (typeof PREFERENCES)[N][number];
/** null until the user has chosen. */
export type Preferences = { [N in PreferenceName]: Preference<N> | null };

export const isPreference = (name: unknown, value: unknown) =>
  typeof name === 'string' && Object.hasOwn(PREFERENCES, name) &&
  (PREFERENCES[name as PreferenceName] as readonly unknown[]).includes(value);

export const readPreferences = (db: Db) =>
  Object.fromEntries(Object.keys(PREFERENCES).map((name) => [name, db.setting(name)])) as Preferences;

/** Which preference applies to these versions, if any. */
function kindOf(members: Memory[]): DuplicateKind | null {
  if (members.length < 2 || members.some((m) => m.mainSha !== members[0]!.mainSha)) return null;
  const withTexts = members.filter((m) => m.overlayFile).length;
  if (withTexts === members.length) return 'differentTexts';
  return withTexts > 0 ? 'textVariants' : null;
}

/** Versions discarded earlier stay out of it: a preference must never bring them back. */
const candidates = (db: Db, reviewId: number) => db.reviewMemories(reviewId).filter((m) => m.status === 'active');

export function countPending(db: Db) {
  const pending: Record<DuplicateKind, number> = { textVariants: 0, differentTexts: 0 };
  for (const review of db.openReviews()) {
    const kind = kindOf(candidates(db, review.id));
    if (kind) pending[kind]++;
  }
  return pending;
}

/** The versions to keep, from oldest to newest. The same list means that nothing was decided. */
function choose(members: Memory[], preferences: Preferences) {
  const { textVariants, differentTexts } = preferences;
  let keep = members;
  if (kindOf(keep) === 'textVariants' && (textVariants === 'with' || textVariants === 'without')) {
    keep = keep.filter((m) => (m.overlayFile !== null) === (textVariants === 'with'));
  }
  if (kindOf(keep) !== 'differentTexts') return { keep, settled: keep.length === 1 };
  if (differentTexts === 'newest') keep = keep.slice(-1);
  if (differentTexts === 'oldest') keep = keep.slice(0, 1);
  return { keep, settled: keep.length === 1 || differentTexts === 'both' };
}

/** Settles pending duplicates. Discarded versions can be restored. Returns the number of groups settled. */
export function applyPreferences(db: Db): number {
  const preferences = readPreferences(db);
  return db.transaction(() => {
    let count = 0;
    for (const review of db.openReviews()) {
      const members = candidates(db, review.id);
      if (!kindOf(members)) continue;
      const { keep, settled } = choose(members, preferences);
      for (const m of members) {
        if (keep.includes(m)) continue;
        db.setStatus(m.id, 'discarded');
        db.removeFromReview(review.id, m.id);
      }
      if (!settled) continue;
      db.resolveReview(review.id);
      count++;
    }
    return count;
  });
}
