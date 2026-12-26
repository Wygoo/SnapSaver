import { useCallback, useEffect, useState } from 'react';
import { fullDate, get, plural, post, type PublicMemory, type Reason, type Review, type State } from './api.ts';
import { Media } from './Media.tsx';
import { PreferenceForm } from './Settings.tsx';

const REASONS: Record<Reason, string> = {
  same_image: 'Même image, textes ou dessins différents',
  same_id: 'Même identifiant Snapchat, contenu différent',
  same_time: 'Prise au même instant, peut-être recompressée',
};

export function Duplicates({ state, onChange }: { state: State; onChange: () => Promise<void> }) {
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [hidden, setHidden] = useState<PublicMemory[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [r, h] = await Promise.all([get<Review[]>('/api/duplicates'), get<PublicMemory[]>('/api/discarded')]);
      setReviews(r);
      setHidden(h);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load, state.reviews]);

  async function act(url: string, body?: object) {
    try {
      await post(url, body);
    } catch (e) {
      return setError((e as Error).message);
    }
    await Promise.all([load(), onChange()]);
  }

  if (!reviews) return <p className="center">{error || 'Chargement…'}</p>;
  const review = reviews[0];
  return (
    <main className="page wide">
      <h1>Doublons</h1>
      {error && <p className="alert" role="alert">{error}</p>}
      {!review && <p>Aucun doublon à vérifier.</p>}
      {state.preference === null && state.textVariants > 0 && (
        <section className="card"><PreferenceForm state={state} onChange={onChange} /></section>
      )}
      {review && (
        <section>
          <p>{REASONS[review.reason]}. Encore {plural(reviews.length, 'groupe')} à vérifier.</p>
          <div className="compare">
            {review.memories.map((m) => (
              <figure key={m.id}>
                <Media memory={m} overlay />
                <figcaption>{fullDate(m.date)}</figcaption>
                <button onClick={() => act(`/api/duplicates/${review.id}`, { keep: [m.id] })}>Garder celle-ci</button>
              </figure>
            ))}
          </div>
          <button className="primary" onClick={() => act(`/api/duplicates/${review.id}`, { keep: review.memories.map((m) => m.id) })}>
            {review.memories.length > 2 ? 'Les garder toutes' : 'Garder les deux'}
          </button>
        </section>
      )}
      {hidden.length > 0 && (
        <details>
          <summary>{plural(hidden.length, 'version écartée', 'versions écartées')}</summary>
          <p className="muted">Elles n’apparaissent plus dans la galerie, mais rien n’est effacé.</p>
          <div className="discarded">
            {hidden.map((m) => (
              <figure key={m.id}>
                <img src={`/files/thumb/${m.id}`} alt="" loading="lazy" />
                <figcaption>{fullDate(m.date)}</figcaption>
                <button onClick={() => act(`/api/discarded/${m.id}/restore`)}>Restaurer</button>
              </figure>
            ))}
          </div>
        </details>
      )}
    </main>
  );
}
