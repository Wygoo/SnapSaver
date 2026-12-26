import { useEffect, useState, type FormEvent } from 'react';
import { decideAll, DeletedDialog, type Decisions } from './DeletedDialog.tsx';
import { PendingPreferences } from './Settings.tsx';
import { get, gigabytes, plural, post, shortDate, type Analysis, type State } from './api.ts';

interface Props { state: State; onChange: () => Promise<void>; onDone: (page: 'gallery' | 'duplicates') => void }

export function Import({ state, onChange, onDone }: Props) {
  const [folder, setFolder] = useState(state.defaultFolder);
  const [zips, setZips] = useState<string[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [decisions, setDecisions] = useState<Decisions>(new Map());
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { running, progress, report, error: importError } = state.import;

  async function attempt(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const search = (event: FormEvent) => {
    event.preventDefault();
    void attempt(async () => {
      setAnalysis(null);
      setZips(null);
      const found = await get<string[]>(`/api/zips?folder=${encodeURIComponent(folder)}`);
      setZips(found);
      setChosen(new Set(found));
    });
  };
  const toggle = (zip: string) => {
    const next = new Set(chosen);
    if (!next.delete(zip)) next.add(zip);
    setChosen(next);
    setAnalysis(null);
  };
  const body = { folder, zips: [...chosen] };

  if (running) {
    return (
      <main className="page">
        <h1>Import en cours</h1>
        <progress max={progress?.total || 1} value={progress?.done ?? 0} aria-label="Avancement de l’import" />
        <p>{progress ? `${progress.done.toLocaleString('fr-FR')} sur ${plural(progress.total, 'memory', 'memories')}` : 'Lecture des zips…'}</p>
        <p className="muted">Si tu fermes l’application, relance simplement l’import : il reprendra où il en était.</p>
      </main>
    );
  }

  const deleted = analysis?.deleted ?? [];
  const restored = deleted.filter((m) => decisions.get(m.id));
  const undecided = deleted.length - decisions.size;
  const todo = analysis ? analysis.added + analysis.toReview + analysis.identical + restored.length + undecided : 0;
  const analyze = () => attempt(async () => {
    const found = await post<Analysis>('/api/analyze', body);
    const preference = state.preferences.deletedMemories;
    const automatic = preference === 'ignore' || preference === 'import';
    setAnalysis(found);
    setDecisions(automatic ? decideAll(found.deleted, preference === 'import') : new Map());
    setChoosing(found.deleted.length > 0 && !automatic);
  });
  const launch = () => {
    if (undecided) return setChoosing(true);
    void attempt(async () => {
      await post('/api/import', { ...body, restore: restored.map((m) => m.id) });
      setAnalysis(null);
      await onChange();
    });
  };
  return (
    <main className="page">
      <h1>Importer des memories</h1>
      <p>Indique le dossier où se trouvent les zips envoyés par Snapchat. Ils ne seront ni modifiés ni supprimés.</p>
      <form className="row" onSubmit={search}>
        <label className="grow">
          Dossier des zips
          <input value={folder} onChange={(e) => { setFolder(e.target.value); setZips(null); setAnalysis(null); }} spellCheck={false} />
        </label>
        <button disabled={busy}>Chercher les zips</button>
      </form>

      {zips && (
        <fieldset>
          <legend>{plural(zips.length, 'zip trouvé', 'zips trouvés')}</legend>
          {zips.map((zip) => (
            <label key={zip} className="check">
              <input type="checkbox" checked={chosen.has(zip)} onChange={() => toggle(zip)} /> {zip}
            </label>
          ))}
          <button disabled={busy || !chosen.size} onClick={analyze}>
            {busy ? 'Lecture…' : 'Analyser'}
          </button>
        </fieldset>
      )}
      {(error || importError) && <p className="alert" role="alert">{error || importError}</p>}

      {analysis && (
        <section className="card">
          <h2>{plural(analysis.added, 'nouvelle memory', 'nouvelles memories')}</h2>
          <ul>
            <li>{plural(analysis.known, 'déjà importée')}</li>
            <li>{plural(analysis.identical, 'copie identique', 'copies identiques')}, à fusionner</li>
            <li>{plural(analysis.toReview, 'doublon possible', 'doublons possibles')}, à vérifier ensuite</li>
            {deleted.length > 0 && (
              <li>
                {plural(deleted.length, 'média supprimé auparavant', 'médias supprimés auparavant')} : {restored.length} à importer,{' '}
                {plural(decisions.size - restored.length, 'ignoré')}{undecided > 0 && `, ${undecided} à décider`}{' '}
                <button className="small" onClick={() => setChoosing(true)}>{undecided ? 'Choisir' : 'Modifier'}</button>
              </li>
            )}
          </ul>
          {choosing && (
            <DeletedDialog memories={deleted} state={state} decisions={decisions} onDecide={setDecisions} onChange={onChange}
              onClose={() => setChoosing(false)} />
          )}
          {analysis.toReview > 0 && <PendingPreferences state={state} onChange={onChange} all />}
          {todo > 0
            ? <button className="primary" disabled={busy} onClick={launch}>
                Importer ({gigabytes(restored.reduce((sum, m) => sum + m.bytes, analysis.bytes))})
              </button>
            : <p>Tout est déjà dans ta galerie.</p>}
        </section>
      )}

      {report && !analysis && (
        <section className="card">
          <h2>Import terminé</h2>
          <ul>
            <li>{plural(report.added + report.toReview, 'memory lue', 'memories lues')} dans les zips, en plus de {plural(report.known, 'déjà connue')}</li>
            <li>{plural(report.identical, 'copie identique fusionnée', 'copies identiques fusionnées')}</li>
            {report.restored > 0 && <li>{plural(report.restored, 'média supprimé auparavant, de nouveau dans ta galerie', 'médias supprimés auparavant, de nouveau dans ta galerie')}</li>}
          </ul>
          {report.errors.length > 0 && (
            <details>
              <summary>{plural(report.errors.length, 'fichier en erreur', 'fichiers en erreur')}</summary>
              <ul>{report.errors.map((e) => <li key={e.file}><code>{e.file}</code> : {e.message}</li>)}</ul>
            </details>
          )}
          <div className="row">
            <button className="primary" onClick={() => onDone('gallery')}>Voir la galerie</button>
            {state.reviews > 0 && <button onClick={() => onDone('duplicates')}>Vérifier {plural(state.reviews, 'doublon')}</button>}
          </div>
        </section>
      )}
      <Missing key={state.sources} />
      {(state.conversion.failed ?? 0) > 0 && (
        <p className="alert">
          {plural(state.conversion.failed!, 'vidéo n’a pas pu être convertie', 'vidéos n’ont pas pu être converties')}. Les originaux sont conservés.{' '}
          <button onClick={() => attempt(async () => { await post('/api/conversion/retry'); await onChange(); })}>Réessayer</button>
        </p>
      )}
      <p className="muted">Ta bibliothèque : <code>{state.library}</code></p>
    </main>
  );
}

function Missing() {
  const [days, setDays] = useState<{ day: string; count: number }[]>([]);
  useEffect(() => { get<typeof days>('/api/missing').then(setDays, () => {}); }, []);
  if (!days.length) return null;
  const total = days.reduce((sum, d) => sum + d.count, 0);
  return (
    <section className="card">
      <h2>{plural(total, 'memory manquante', 'memories manquantes')}</h2>
      <p>Snapchat les liste, mais elles ne sont dans aucun zip importé. Il te manque peut-être un zip.</p>
      <details>
        <summary>Voir les dates</summary>
        <ul className="columns">{days.map((d) => <li key={d.day}>{shortDate(d.day)} : {d.count}</li>)}</ul>
      </details>
    </section>
  );
}
