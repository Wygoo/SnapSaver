import { useEffect, useRef, useState } from 'react';
import { decideAll, DeletedDialog, type Decisions } from './DeletedDialog.tsx';
import { ExportHelp } from './ExportHelp.tsx';
import { FolderPath } from './FolderPath.tsx';
import { Hint } from './Hint.tsx';
import { PendingPreferences } from './Settings.tsx';
import { ZipPicker } from './ZipPicker.tsx';
import { fileSize, get, number, plural, post, shortDate, type Analysis, type State, type ZipSummary } from './api.ts';

interface Props { state: State; onChange: () => Promise<void>; onReview: () => void }

function reveal(element: HTMLElement | null) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  element?.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
}

export function Import({ state, onChange, onReview }: Props) {
  const [zips, setZips] = useState<ZipSummary[] | null>(null);
  const [listError, setListError] = useState('');
  const [picking, setPicking] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [decisions, setDecisions] = useState<Decisions>(new Map());
  /** Why the window about deleted media is open: before an import, or to revise the choices. */
  const [choosing, setChoosing] = useState<'launch' | 'review' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** The card of the analysis, then of the report. */
  const result = useRef<HTMLElement>(null);
  const finishing = useRef(false);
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
  // Results open under the list of zips, often below the edge of the window.
  useEffect(() => { if (analysis) reveal(result.current); }, [analysis]);
  useEffect(() => {
    if (running) finishing.current = true;
    else if (finishing.current && (zips || listError)) {
      finishing.current = false;
      reveal(result.current);
    }
  }, [running, zips, listError]);
  // Listed again when the folder changes, and after an import since the zips are then known.
  useEffect(() => {
    if (running) return setZips(null);
    let alive = true;
    setZips(null);
    setListError('');
    get<ZipSummary[]>('/api/zips').then((found) => { if (alive) setZips(found); }, (e: Error) => { if (alive) setListError(e.message); });
    return () => { alive = false; };
  }, [state.importFolder, state.sources, running]);
  const choose = (next: Set<string>) => {
    setChosen(next);
    setAnalysis(null);
  };
  const pickFolder = async () => {
    setPicking(true);
    await attempt(async () => {
      const { folder } = await post<{ folder: string | null }>('/api/import-folder');
      if (!folder) return;
      choose(new Set());
      await onChange();
    });
    setPicking(false);
  };
  const body = { zips: [...chosen] };

  if (running) {
    return (
      <main className="page">
        <h1>Import en cours</h1>
        <progress max={progress?.total || 1} value={progress?.done ?? 0} aria-label="Avancement de l’import" />
        <p>{progress ? `${number(progress.done)} sur ${plural(progress.total, 'média')}` : 'Lecture des fichiers…'}</p>
        <p className="muted">Si tu fermes l’application, relance simplement l’import : il reprendra où il en était.</p>
      </main>
    );
  }

  const deleted = analysis?.deleted ?? [];
  const restored = deleted.filter((m) => decisions.get(m.id));
  const bytes = restored.reduce((sum, m) => sum + m.bytes, analysis?.bytes ?? 0);
  const undecided = deleted.length - decisions.size;
  const todo = analysis ? analysis.added + analysis.toReview + analysis.identical + restored.length + undecided : 0;
  const analyze = () => attempt(async () => {
    const found = await post<Analysis>('/api/analyze', body);
    const preference = state.preferences.deletedMemories;
    const automatic = preference === 'ignore' || preference === 'import';
    setAnalysis(found);
    setDecisions(automatic ? decideAll(found.deleted, preference === 'import') : new Map());
    setChoosing(found.deleted.length > 0 && !automatic ? 'review' : null);
  });
  const launch = (final: Decisions) => {
    if (final.size < deleted.length) return setChoosing('launch');
    void attempt(async () => {
      await post('/api/import', { ...body, restore: deleted.flatMap((m) => (final.get(m.id) ? [m.id] : [])) });
      choose(new Set());
      await onChange();
    });
  };
  return (
    <main className="page">
      <h1>Importer des médias</h1>
      <p>Choisis le dossier où se trouvent les zips envoyés par Snapchat, ou les dossiers obtenus en les dézippant. Ils ne seront ni modifiés ni supprimés.</p>
      <ExportHelp open={state.sources === 0 && zips?.length === 0} />
      <div className="folder">
        <div className="grow">
          <strong>Dossier des zips</strong>
          <FolderPath path={state.importFolder} />
        </div>
        <button disabled={busy} onClick={pickFolder}>{picking ? 'Choisis dans la fenêtre…' : 'Choisir le dossier'}</button>
      </div>

      {listError ? <p className="alert" role="alert">{listError}</p>
        : !zips ? <p className="muted">Lecture du dossier…</p>
          : !zips.length ? <p>Il n’y a ni zip ni dossier dézippé ici. Si tu as déjà téléchargé les tiens, clique sur « Choisir le dossier ».</p>
            : (
              <>
                <ZipPicker zips={zips} chosen={chosen} onChoose={choose} />
                <button className={analysis ? undefined : 'primary'} disabled={busy || !chosen.size} onClick={analyze}>
                  {busy && !picking ? 'Lecture…' : 'Analyser'}
                </button>
              </>
            )}
      {(error || importError) && <p className="alert" role="alert">{error || importError}</p>}

      {analysis && (
        <section className="card" ref={result}>
          <h2>{analysis.added ? plural(analysis.added, 'nouveau média', 'nouveaux médias') : 'Aucun nouveau média'}</h2>
          <ul>
            {analysis.known > 0 && <li>{plural(analysis.known, 'média déjà importé', 'médias déjà importés')}</li>}
            {analysis.identical > 0 && <li>{plural(analysis.identical, 'copie identique', 'copies identiques')}, à fusionner</li>}
            {analysis.toReview > 0 && <li>{plural(analysis.toReview, 'doublon possible', 'doublons possibles')}, à vérifier ensuite</li>}
            {deleted.length > 0 && (
              <li>
                {plural(deleted.length, 'média supprimé auparavant', 'médias supprimés auparavant')} : {restored.length} à importer,{' '}
                {plural(decisions.size - restored.length, 'ignoré')}{undecided > 0 && `, ${undecided} à décider`}{' '}
                <button className="small" onClick={() => setChoosing('review')}>{undecided ? 'Choisir' : 'Modifier'}</button>
              </li>
            )}
          </ul>
          {choosing && (
            <DeletedDialog memories={deleted} state={state} onChange={onChange} onClose={() => setChoosing(null)}
              onDone={(final) => {
                setDecisions(final);
                setChoosing(null);
                if (choosing === 'launch') launch(final);
              }} />
          )}
          {analysis.toReview > 0 && <PendingPreferences state={state} onChange={onChange} all />}
          {todo > 0
            ? <button className="primary" disabled={busy} onClick={() => launch(decisions)}>
                Importer{bytes > 0 && ` (${fileSize(bytes)})`}
              </button>
            : <p>Tout est déjà dans ta galerie.</p>}
        </section>
      )}

      {report && !analysis && (
        <section className="card" ref={result}>
          <h2>Import terminé</h2>
          <ul>
            {(report.stored > 0 || !report.restored) && (
              <li>{report.stored ? plural(report.stored, 'média ajouté', 'médias ajoutés') : 'Aucun média ajouté'} à ta galerie</li>
            )}
            {report.known > 0 && <li>{plural(report.known, 'média déjà importé', 'médias déjà importés')}</li>}
            {report.identical > 0 && <li>{plural(report.identical, 'copie identique fusionnée', 'copies identiques fusionnées')}</li>}
            {report.restored > 0 && <li>{plural(report.restored, 'média supprimé remis dans ta galerie', 'médias supprimés remis dans ta galerie')}</li>}
          </ul>
          {report.errors.length > 0 && (
            <details>
              <summary>{plural(report.errors.length, 'fichier en erreur', 'fichiers en erreur')}</summary>
              <ul>{report.errors.map((e) => <li key={e.file}><code>{e.file}</code> : {e.message}</li>)}</ul>
            </details>
          )}
          {state.reviews > 0 && <button className="primary" onClick={onReview}>Vérifier {plural(state.reviews, 'doublon')}</button>}
        </section>
      )}
      <Missing key={state.sources} />
      {(state.conversion.failed ?? 0) > 0 && (
        <p className="alert">
          {plural(state.conversion.failed!, 'vidéo n’a pas pu être convertie', 'vidéos n’ont pas pu être converties')}. {state.conversion.failed! > 1 ? 'Les originaux sont conservés' : 'L’original est conservé'}.{' '}
          <button onClick={() => attempt(async () => { await post('/api/conversion/retry'); await onChange(); })}>Réessayer</button>
        </p>
      )}
      <p className="muted path library">
        <Hint side="above" label="À quoi sert ce dossier ?" text="Les photos et les vidéos peuvent être retrouvées dans ce dossier." />
        <span>Ta bibliothèque :</span> <FolderPath path={state.library} />
      </p>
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
      <h2>{plural(total, 'média manquant', 'médias manquants')}</h2>
      <p>
        {total > 1 ? 'Snapchat les liste, mais ils ne sont' : 'Snapchat le liste, mais il n’est'} dans aucun zip importé. Il te manque peut-être un zip.
      </p>
      <details>
        <summary>Voir les dates</summary>
        <ul className="columns">{days.map((d) => <li key={d.day}>{shortDate(d.day)} : {d.count}</li>)}</ul>
      </details>
    </section>
  );
}
