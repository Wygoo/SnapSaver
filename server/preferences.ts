// Applies the user's preference to photos that exist both with and without texts or drawings.
import type { Db, Memory } from './db.ts';

export const PREFERENCES = ['with', 'without', 'ask'] as const;
export type Preference = (typeof PREFERENCES)[number];
export const isPreference = (value: unknown): value is Preference => PREFERENCES.includes(value as Preference);

/** Same original image, with texts or drawings on one side and without on the other. */
export const isTextVariant = (members: Memory[]) =>
  members.every((m) => m.mainSha === members[0]?.mainSha) &&
  members.some((m) => m.overlayFile) && members.some((m) => !m.overlayFile);

export const countTextVariants = (db: Db) =>
  db.openReviews().filter((review) => isTextVariant(db.reviewMemories(review.id))).length;

/** Settles pending duplicates. Discarded versions can be restored. Returns the number of groups settled. */
export function applyPreference(db: Db): number {
  const preference = db.setting('textVariants');
  if (preference !== 'with' && preference !== 'without') return 0;
  return db.transaction(() => {
    let settled = 0;
    for (const review of db.openReviews()) {
      const members = db.reviewMemories(review.id);
      if (!isTextVariant(members)) continue;
      const keep = members.filter((m) => (m.overlayFile !== null) === (preference === 'with'));
      for (const m of members) {
        if (keep.includes(m)) continue;
        db.setStatus(m.id, 'discarded');
        db.removeFromReview(review.id, m.id);
      }
      // When several different texts remain, the choice still belongs to the user.
      if (keep.length > 1) continue;
      db.setStatus(keep[0]!.id, 'active');
      db.resolveReview(review.id);
      settled++;
    }
    return settled;
  });
}
