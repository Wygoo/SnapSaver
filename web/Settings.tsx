import { useState } from 'react';
import { plural, post, type DuplicateKind, type PreferenceName, type State } from './api.ts';

interface Props { state: State; onChange: () => Promise<void> }

const ASK = { value: 'ask', label: 'Me laisser choisir à chaque fois' };
const RESTORABLE = 'Les versions écartées ne sont pas effacées : tu peux les restaurer.';
const FORMS: Record<PreferenceName, { title: string; note: string; choices: { value: string; label: string }[] }> = {
  textVariants: {
    title: 'Quand une même photo existe avec et sans textes ou dessins',
    note: RESTORABLE,
    choices: [
      { value: 'with', label: 'Toujours garder la version avec textes et dessins' },
      { value: 'without', label: 'Toujours garder la version sans textes ni dessins' },
      ASK,
    ],
  },
  differentTexts: {
    title: 'Quand une même photo existe avec des textes ou dessins différents',
    note: RESTORABLE,
    choices: [
      { value: 'newest', label: 'Toujours garder la plus récente' },
      { value: 'oldest', label: 'Toujours garder la plus ancienne' },
      { value: 'both', label: 'Toujours garder toutes les versions' },
      ASK,
    ],
  },
  deletedMemories: {
    title: 'Quand un import contient des médias que tu as supprimés',
    note: 'Tu peux toujours changer d’avis avant de lancer un import.',
    choices: [
      { value: 'ignore', label: 'Ne pas importer les médias supprimés manuellement précédemment' },
      { value: 'import', label: 'Importer tous les médias supprimés précédemment' },
      ASK,
    ],
  },
};
const DUPLICATES: DuplicateKind[] = ['textVariants', 'differentTexts'];

/** The questions about duplicates that are not answered yet, limited to those that matter now. */
export function PendingPreferences({ state, onChange, all = false }: Props & { all?: boolean }) {
  return DUPLICATES.filter((name) => state.preferences[name] === null && (all || state.pendingDuplicates[name] > 0))
    .map((name) => <PreferenceForm key={name} name={name} state={state} onChange={onChange} />);
}

/** Saved as soon as an answer is clicked. */
function PreferenceForm({ name, state, onChange }: Props & { name: PreferenceName }) {
  const { title, choices, note } = FORMS[name];
  const saved = state.preferences[name];
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function save(value: string) {
    setSaving(value);
    setMessage('');
    setError('');
    try {
      const { settled } = await post<{ settled: number }>('/api/preferences', { name, value });
      await onChange();
      setMessage(settled > 0 ? `Enregistré. ${plural(settled, 'doublon réglé', 'doublons réglés')}.` : 'Enregistré.');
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
      <p className="muted">{saved === null ? `Pas encore choisi : l’app te demandera. ${note}` : note}</p>
      <p role="status" className="saved">{message}</p>
      {error && <p className="alert" role="alert">{error}</p>}
    </fieldset>
  );
}

export function Settings({ state, onChange, onOpen }: Props & { onOpen: () => void }) {
  return (
    <main className="page">
      <h1>Paramètres</h1>
      <section className="card">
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
    </main>
  );
}
