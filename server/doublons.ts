// Applique la préférence de l'utilisateur aux photos présentes avec et sans textes ou dessins.
import type { Db, Memory } from './db.ts';

export const PREFERENCES = ['avec', 'sans', 'demander'] as const;
export type Preference = (typeof PREFERENCES)[number];
export const isPreference = (value: unknown): value is Preference => PREFERENCES.includes(value as Preference);

/** Même image d'origine, avec textes ou dessins d'un côté et sans de l'autre. */
export const isTextVariant = (members: Memory[]) =>
  members.every((m) => m.mainSha === members[0]?.mainSha) &&
  members.some((m) => m.overlayFile) && members.some((m) => !m.overlayFile);

export const countTextVariants = (db: Db) =>
  db.openReviews().filter((review) => isTextVariant(db.reviewMemories(review.id))).length;

/** Traite les doublons en attente. Les versions écartées restent récupérables. Renvoie le nombre de groupes réglés. */
export function applyPreference(db: Db): number {
  const preference = db.setting('doublonsTexte');
  if (preference !== 'avec' && preference !== 'sans') return 0;
  return db.transaction(() => {
    let settled = 0;
    for (const review of db.openReviews()) {
      const members = db.reviewMemories(review.id);
      if (!isTextVariant(members)) continue;
      const keep = members.filter((m) => (m.overlayFile !== null) === (preference === 'avec'));
      for (const m of members) {
        if (keep.includes(m)) continue;
        db.setStatus(m.id, 'ecartee');
        db.removeFromReview(review.id, m.id);
      }
      // S'il reste plusieurs textes différents, c'est toujours à l'utilisateur de choisir.
      if (keep.length > 1) continue;
      db.setStatus(keep[0]!.id, 'active');
      db.resolveReview(review.id);
      settled++;
    }
    return settled;
  });
}
