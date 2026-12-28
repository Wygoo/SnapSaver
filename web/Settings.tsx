import { useState } from 'react';
import { FolderPath } from './FolderPath.tsx';
import { plural, post, type DuplicateKind, type PreferenceName, type State } from './api.ts';

interface Props { state: State; onChange: () => Promise<void> }

const ASK = { value: 'ask', label: 'Me demander' };
const FORMS: Record<PreferenceName, { title: string; choices: { value: string; label: string }[] }> = {
  textVariants: {
    title: 'La même photo existe avec et sans textes ou dessins. Laquelle garder ?',
    choices: [
      { value: 'with', label: 'Avec textes' },
      { value: 'without', label: 'Sans textes' },
      ASK,
    ],
  },
  differentTexts: {
    title: 'La même photo existe avec des textes ou dessins différents. Laquelle garder ?',
    choices: [
      { value: 'newest', label: 'La plus récente' },
      { value: 'oldest', label: 'La plus ancienne' },
      { value: 'both', label: 'Toutes' },
      ASK,
    ],
  },
  deletedMemories: {
    title: 'Un import contient des médias que tu as supprimés. Que faire ?',
    choices: [
      { value: 'ignore', label: 'Les ignorer' },
      { value: 'import', label: 'Les importer' },
      ASK,
    ],
  },
};
const DUPLICATES: DuplicateKind[] = ['textVariants', 'differentTexts'];

/** The questions about duplicates that are not answered yet, limited to those that matter now. */
export function PendingPreferences({ state, onChange, all = false }: Props & { all?: boolean }) {
  const names = DUPLICATES.filter((name) => state.preferences[name] === null && (all || state.pendingDuplicates[name] > 0));
  if (!names.length) return null;
  return (
    <section>
      <h2>Régler les doublons d’un coup</h2>
      <p className="muted">
        Ta réponse vaudra aussi pour les prochains imports. Les versions écartées ne sont pas effacées : tu peux les restaurer.
      </p>
      {names.map((name) => <PreferenceForm key={name} name={name} state={state} onChange={onChange} />)}
    </section>
  );
}

/** Saved as soon as an answer is clicked. */
function PreferenceForm({ name, state, onChange }: Props & { name: PreferenceName }) {
  const { title, choices } = FORMS[name];
  const saved = state.preferences[name];
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState('');

  async function save(value: string) {
    setSaving(value);
    setError('');
    try {
      await post('/api/preferences', { name, value });
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(null);
    }
  }
  return (
    <fieldset>
      <legend>{title}</legend>
      {choices.map(({ value, label }) => (
        <label key={value} className="check">
          <input type="radio" name={name} checked={(saving ?? saved) === value} onChange={() => save(value)} /> {label}
        </label>
      ))}
      {error && <p className="alert" role="alert">{error}</p>}
    </fieldset>
  );
}

/** Only in the installed app, which then starts again on the new folder. */
function LibraryFolder({ state }: { state: State }) {
  const [step, setStep] = useState<'idle' | 'asking' | 'restarting'>('idle');
  const [error, setError] = useState('');
  const importing = state.import.running;
  async function change() {
    setStep('asking');
    setError('');
    try {
      const { changed } = await post<{ changed: boolean }>('/api/library-folder');
      setStep(changed ? 'restarting' : 'idle');
    } catch (e) {
      setError((e as Error).message);
      setStep('idle');
    }
  }
  return (
    <section className="card">
      <h2>Dossier de ta bibliothèque</h2>
      <p>Tes photos et vidéos sont rangées ici :</p>
      <p className="path"><FolderPath path={state.library} /></p>
      <button disabled={step !== 'idle' || importing} title={importing ? 'Attends la fin de l’import' : undefined} onClick={change}>
        {step === 'idle' ? 'Changer de dossier' : step === 'asking' ? 'Choisis dans la fenêtre…' : 'L’application redémarre…'}
      </button>
      {error && <p className="alert" role="alert">{error}</p>}
    </section>
  );
}

export function Settings({ state, onChange, onOpen }: Props & { onOpen: () => void }) {
  return (
    <main className="page">
      <h1>Paramètres</h1>
      <section className="card">
        <h2>Réponses automatiques</h2>
        <p className="muted">
          L’app applique tes réponses à chaque import. Sans réponse, elle te demande. Les versions écartées ne sont pas effacées : tu
          peux les restaurer.
        </p>
        {(Object.keys(FORMS) as PreferenceName[]).map((name) => <PreferenceForm key={name} name={name} state={state} onChange={onChange} />)}
      </section>
      <section className="card">
        <h2>Doublons</h2>
        <p>
          {state.reviews > 0 ? `${plural(state.reviews, 'groupe')} à vérifier` : 'Aucun doublon à vérifier'}
          {state.hidden > 0 && `, ${plural(state.hidden, 'version écartée', 'versions écartées')}`}.
        </p>
        <button onClick={onOpen}>Ouvrir les doublons</button>
      </section>
      {state.desktop && <LibraryFolder state={state} />}
      {state.desktop && <p className="muted">SnapSaver, version {state.desktop.version}</p>}
    </main>
  );
}
