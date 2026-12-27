import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { get, number, plural, type PublicMemory, type State } from './api.ts';
import { Duplicates } from './Duplicates.tsx';
import { Gallery } from './Gallery.tsx';
import { Hint } from './Hint.tsx';
import { Import } from './Import.tsx';
import { Settings } from './Settings.tsx';
import './style.css';

type Page = 'gallery' | 'duplicates' | 'import' | 'settings';

function App() {
  const [state, setState] = useState<State | null>(null);
  const [memories, setMemories] = useState<PublicMemory[] | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState('');

  const refreshState = useCallback(async () => {
    try {
      setState(await get<State>('/api/state'));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  const refreshMemories = useCallback(
    () => get<PublicMemory[]>('/api/memories').then(setMemories, (e: Error) => setError(e.message)), []);
  const refreshAll = useCallback(async () => { await Promise.all([refreshMemories(), refreshState()]); }, [refreshMemories, refreshState]);

  const importing = state?.import.running ?? false;
  const waiting = state?.conversion.pending ?? 0;
  useEffect(() => { void refreshState(); }, [refreshState]);
  useEffect(() => {
    const timer = setInterval(refreshState, importing ? 700 : 4000);
    return () => clearInterval(timer);
  }, [importing, refreshState]);
  // The list changes at the end of an import or when a duplicate is settled.
  useEffect(() => { if (!importing) void refreshMemories(); }, [importing, state?.active, refreshMemories]);

  if (!state || !memories) return <p className="center">{error || 'Chargement…'}</p>;
  const current = page ?? (state.active > 0 && !importing ? 'gallery' : 'import');
  const tab = (id: Page, label: string, badge = 0) => (
    <button className="tab" aria-current={current === id ? 'page' : undefined} onClick={() => setPage(id)}>
      {label}{badge > 0 && <span className="badge">{number(badge)}</span>}
    </button>
  );

  return (
    <>
      <header>
        <nav aria-label="Pages">
          {tab('gallery', 'Galerie')}
          {state.reviews > 0 && tab('duplicates', 'Doublons', state.reviews)}
          {tab('import', 'Importer')}
        </nav>
        <div className="header-end">
        {waiting > 0 && (
          <span className="status">
            Conversion des vidéos : {plural(waiting, 'restante')}{' '}
            <Hint side="below" label="À quoi sert la conversion ?"
              text="Tes vidéos sont préparées pour être lues partout. Ça se fait en arrière-plan : tu peux continuer à utiliser l’app. Si tu la fermes ou si le PC se met en veille, ça reprendra à la réouverture ou au réveil." />
          </span>
        )}
        <button className="tab icon" aria-label="Paramètres" title="Paramètres" aria-current={current === 'settings' ? 'page' : undefined}
          onClick={() => setPage('settings')}><Gear /></button>
        </div>
      </header>
      {error && <p className="alert" role="alert">{error}</p>}
      {current === 'gallery' && <Gallery memories={memories} onImport={() => setPage('import')} onChange={refreshAll} />}
      {current === 'duplicates' && <Duplicates state={state} onChange={refreshState} />}
      {current === 'settings' && <Settings state={state} onChange={refreshState} onOpen={() => setPage('duplicates')} />}
      {current === 'import' && <Import state={state} onChange={refreshState} onReview={() => setPage('duplicates')} />}
    </>
  );
}

const Gear = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
