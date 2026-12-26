import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { get, number, type PublicMemory, type State } from './api.ts';
import { Duplicates } from './Duplicates.tsx';
import { Gallery } from './Gallery.tsx';
import { Import } from './Import.tsx';
import { Settings } from './Settings.tsx';
import './style.css';

type Page = 'galerie' | 'doublons' | 'import' | 'parametres';

function App() {
  const [state, setState] = useState<State | null>(null);
  const [memories, setMemories] = useState<PublicMemory[] | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState('');

  const refreshState = useCallback(async () => {
    try {
      setState(await get<State>('/api/etat'));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  const refreshMemories = useCallback(() => {
    get<PublicMemory[]>('/api/memories').then(setMemories, (e: Error) => setError(e.message));
  }, []);

  const importing = state?.import.enCours ?? false;
  const waiting = state?.conversion.attente ?? 0;
  useEffect(() => { void refreshState(); }, [refreshState]);
  useEffect(() => {
    const timer = setInterval(refreshState, importing ? 700 : 4000);
    return () => clearInterval(timer);
  }, [importing, refreshState]);
  // La liste change à la fin d'un import ou quand un doublon est tranché.
  useEffect(() => { if (!importing) refreshMemories(); }, [importing, state?.active, refreshMemories]);

  if (!state || !memories) return <p className="center">{error || 'Chargement…'}</p>;
  const current = page ?? (state.active > 0 && !importing ? 'galerie' : 'import');
  const tab = (id: Page, label: string, badge = 0) => (
    <button className="tab" aria-current={current === id ? 'page' : undefined} onClick={() => setPage(id)}>
      {label}{badge > 0 && <span className="badge">{number(badge)}</span>}
    </button>
  );

  return (
    <>
      <header>
        <nav aria-label="Pages">
          {tab('galerie', 'Galerie')}
          {state.reviews > 0 && tab('doublons', 'Doublons', state.reviews)}
          {tab('import', 'Importer')}
          {tab('parametres', 'Paramètres')}
        </nav>
        {waiting > 0 && (
          <span className="status" title="La galerie reste utilisable pendant ce temps">
            Conversion des vidéos : {number(waiting)} restantes
          </span>
        )}
      </header>
      {error && <p className="alert" role="alert">{error}</p>}
      {current === 'galerie' && <Gallery memories={memories} onImport={() => setPage('import')} />}
      {current === 'doublons' && <Duplicates state={state} onChange={refreshState} />}
      {current === 'parametres' && <Settings state={state} onChange={refreshState} onOpen={() => setPage('doublons')} />}
      {current === 'import' && <Import state={state} onChange={refreshState} onDone={setPage} />}
    </>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
