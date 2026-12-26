import { useEffect, useState, type FormEvent } from 'react';
import { PreferenceForm } from './Settings.tsx';
import { get, gigabytes, plural, post, shortDate, type Analysis, type State } from './api.ts';

interface Props { state: State; onChange: () => Promise<void>; onDone: (page: 'galerie' | 'doublons') => void }

export function Import({ state, onChange, onDone }: Props) {
  const [folder, setFolder] = useState(state.dossierParDefaut);
  const [zips, setZips] = useState<string[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { enCours, progres, rapport, erreur } = state.import;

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
      const found = await get<string[]>(`/api/zips?dossier=${encodeURIComponent(folder)}`);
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
  const body = { dossier: folder, zips: [...chosen] };

  if (enCours) {
    return (
      <main className="page">
        <h1>Import en cours</h1>
        <progress max={progres?.total || 1} value={progres?.fait ?? 0} aria-label="Avancement de l’import" />
        <p>{progres ? `${progres.fait.toLocaleString('fr-FR')} sur ${plural(progres.total, 'memory', 'memories')}` : 'Lecture des zips…'}</p>
        <p className="muted">Si tu fermes l’application, relance simplement l’import : il reprendra où il en était.</p>
      </main>
    );
  }

  const todo = analysis ? analysis.nouvelles + analysis.aVerifier + analysis.identiques : 0;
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
          <button disabled={busy || !chosen.size} onClick={() => attempt(async () => setAnalysis(await post<Analysis>('/api/analyse', body)))}>
            {busy ? 'Lecture…' : 'Analyser'}
          </button>
        </fieldset>
      )}
      {(error || erreur) && <p className="alert" role="alert">{error || erreur}</p>}

      {analysis && (
        <section className="card">
          <h2>{plural(analysis.nouvelles, 'nouvelle memory', 'nouvelles memories')}</h2>
          <ul>
            <li>{plural(analysis.connues, 'déjà importée')}</li>
            <li>{plural(analysis.identiques, 'copie identique', 'copies identiques')}, à fusionner</li>
            <li>{plural(analysis.aVerifier, 'doublon possible', 'doublons possibles')}, à vérifier ensuite</li>
          </ul>
          {analysis.aVerifier > 0 && state.preference === null && <PreferenceForm state={state} onChange={onChange} />}
          {todo > 0
            ? <button className="primary" disabled={busy} onClick={() => attempt(async () => { await post('/api/import', body); setAnalysis(null); await onChange(); })}>
                Importer ({gigabytes(analysis.octets)})
              </button>
            : <p>Tout est déjà dans ta galerie.</p>}
        </section>
      )}

      {rapport && !analysis && (
        <section className="card">
          <h2>Import terminé</h2>
          <ul>
            <li>{plural(rapport.nouvelles + rapport.aVerifier, 'memory lue', 'memories lues')} dans les zips, en plus de {plural(rapport.connues, 'déjà connue')}</li>
            <li>{plural(rapport.identiques, 'copie identique', 'copies identiques')} fusionnées</li>
          </ul>
          {rapport.erreurs.length > 0 && (
            <details>
              <summary>{plural(rapport.erreurs.length, 'fichier en erreur', 'fichiers en erreur')}</summary>
              <ul>{rapport.erreurs.map((e) => <li key={e.fichier}><code>{e.fichier}</code> : {e.message}</li>)}</ul>
            </details>
          )}
          <div className="row">
            <button className="primary" onClick={() => onDone('galerie')}>Voir la galerie</button>
            {state.reviews > 0 && <button onClick={() => onDone('doublons')}>Vérifier {plural(state.reviews, 'doublon')}</button>}
          </div>
        </section>
      )}
      <Missing key={state.sources} />
      {(state.conversion.echec ?? 0) > 0 && (
        <p className="alert">
          {plural(state.conversion.echec!, 'vidéo n’a pas pu être convertie', 'vidéos n’ont pas pu être converties')}. Les originaux sont conservés.{' '}
          <button onClick={() => attempt(async () => { await post('/api/conversion/reessayer'); await onChange(); })}>Réessayer</button>
        </p>
      )}
      <p className="muted">Ta bibliothèque : <code>{state.bibliotheque}</code></p>
    </main>
  );
}

function Missing() {
  const [days, setDays] = useState<{ day: string; count: number }[]>([]);
  useEffect(() => { get<typeof days>('/api/manquantes').then(setDays, () => {}); }, []);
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
