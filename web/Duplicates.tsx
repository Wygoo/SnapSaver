import { useCallback, useEffect, useRef, useState } from 'react';
import { fullDate, get, plural, post, shortDate, type PublicMemory, type Reason, type Review, type State } from './api.ts';
import { CompareDialog } from './CompareDialog.tsx';
import { DeleteDialog } from './DeleteDialog.tsx';
import { Media } from './Media.tsx';
import { closeMenus } from './Menu.tsx';
import { SelectionBar } from './SelectionBar.tsx';
import { PendingPreferences } from './Settings.tsx';
import { Thumb } from './Thumb.tsx';
import { useSelection } from './useSelection.ts';
import { Viewer } from './Viewer.tsx';

const REASONS: Record<Reason, string> = {
  same_image: 'Même image, textes ou dessins différents',
  same_id: 'Même identifiant Snapchat, contenu différent',
  same_time: 'Prise au même instant, peut-être recompressée',
};

export function Duplicates({ state, onChange }: { state: State; onChange: () => Promise<void> }) {
  const page = useRef<HTMLElement>(null);
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [hidden, setHidden] = useState<PublicMemory[]>([]);
  const [error, setError] = useState('');
  const [opened, setOpened] = useState<number | null>(null);
  const [compared, setCompared] = useState<PublicMemory | null>(null);
  const [deleting, setDeleting] = useState<PublicMemory[] | null>(null);
  const { selected, ranks, selecting, pick, clear, selectAll, area } = useSelection(hidden, page);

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
  useEffect(() => { void load(); }, [load, state.reviews, state.hidden]);
  const refresh = () => Promise.all([load(), onChange()]);

  async function act(url: string, body?: object) {
    try {
      await post(url, body);
    } catch (e) {
      return setError((e as Error).message);
    }
    await refresh();
  }
  const restore = async (memories: PublicMemory[]) => {
    await act('/api/discarded/restore', { ids: memories.map((m) => m.id) });
    clear();
  };
  const actions = (memories: PublicMemory[]) => [
    { label: 'Restaurer', onSelect: () => void restore(memories) },
    { label: 'Supprimer', danger: true, onSelect: () => setDeleting(memories) },
  ];
  const close = useCallback(() => setOpened(null), []);

  if (!reviews) return <p className="center">{error || 'Chargement…'}</p>;
  const review = reviews[0];
  return (
    <>
      {selecting && <SelectionBar count={selected.length} items={actions(selected)} scroller={page} onCancel={clear} />}
      <main className="page wide" ref={page} onScroll={closeMenus}>
        <h1>Doublons</h1>
        {error && <p className="alert" role="alert">{error}</p>}
        {!review && <p>Aucun doublon à vérifier.</p>}
        <div className="card"><PendingPreferences state={state} onChange={onChange} /></div>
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
          <section className={selecting ? 'discarded selecting' : 'discarded'} {...area}>
            <div className="section-head">
              <h2>{plural(hidden.length, 'version écartée', 'versions écartées')}</h2>
              <button onClick={selectAll} disabled={selected.length === hidden.length}>Tout sélectionner</button>
            </div>
            <p className="muted">{hidden.length > 1 ? 'Elles n’apparaissent' : 'Elle n’apparaît'} plus dans la galerie, mais rien n’est effacé.</p>
            <div className="thumbs">
              {hidden.map((m, i) => (
                <figure key={m.id}>
                  <Thumb memory={m} rank={ranks.get(m.id)} selecting={selecting} onPick={pick} onOpen={() => setOpened(i)}
                    menu={[{ label: 'Voir le doublon', onSelect: () => setCompared(m) }, ...actions([m])]} />
                  <figcaption>{shortDate(m.date)}</figcaption>
                </figure>
              ))}
            </div>
          </section>
        )}
        {opened !== null && hidden[opened] && <Viewer memories={hidden} index={opened} onMove={setOpened} onClose={close} />}
        {compared && <CompareDialog memory={compared} onClose={() => setCompared(null)} />}
        {deleting && (
          <DeleteDialog memories={deleting} onClose={() => setDeleting(null)}
            onDone={async () => { await refresh(); clear(); setDeleting(null); }} />
        )}
      </main>
    </>
  );
}
