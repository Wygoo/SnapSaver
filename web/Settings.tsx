import { useState } from 'react';
import { plural, post, type PreferenceName, type State } from './api.ts';

interface Props { state: State; onChange: () => Promise<void> }

const ASK = { value: 'ask', label: 'Me laisser choisir à chaque fois' };
const FORMS: Record<PreferenceName, { title: string; choices: { value: string; label: string }[] }> = {
  textVariants: {
    title: 'Quand une même photo existe avec et sans textes ou dessins',
    choices: [
      { value: 'with', label: 'Toujours garder la version avec textes et dessins' },
      { value: 'without', label: 'Toujours garder la version sans textes ni dessins' },
      ASK,
    ],
  },
  differentTexts: {
    title: 'Quand une même photo existe avec des textes ou dessins différents',
    choices: [
      { value: 'newest', label: 'Toujours garder la plus récente' },
      { value: 'oldest', label: 'Toujours garder la plus ancienne' },
      { value: 'both', label: 'Toujours garder toutes les versions' },
      ASK,
    ],
  },
};
const NAMES = Object.keys(FORMS) as PreferenceName[];

/** The questions the user has not answered yet, limited to those that matter now. */
export function PendingPreferences({ state, onChange, all = false }: Props & { all?: boolean }) {
  return NAMES.filter((name) => state.preferences[name] === null && (all || state.pendingDuplicates[name] > 0))
    .map((name) => <PreferenceForm key={name} name={name} state={state} onChange={onChange} />);
}

function PreferenceForm({ name, state, onChange }: Props & { name: PreferenceName }) {
  const { title, choices } = FORMS[name];
  const saved = state.preferences[name];
  const pending = state.pendingDuplicates[name];
  const [choice, setChoice] = useState<string>(saved ?? 'ask');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const automatic = choice !== 'ask';

  async function save() {
    setMessage('');
    setError('');
    try {
      const { settled } = await post<{ settled: number }>('/api/preferences', { name, value: choice });
      setMessage(settled > 0 ? `Enregistré. ${plural(settled, 'doublon réglé', 'doublons réglés')}.` : 'Enregistré.');
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <fieldset>
      <legend>{title}</legend>
      {choices.map(({ value, label }) => (
        <label key={value} className="check">
          <input type="radio" name={name} checked={choice === value} onChange={() => { setChoice(value); setMessage(''); }} /> {label}
        </label>
      ))}
      {automatic && (
        <p className="muted">
          {pending > 0 && `S’applique aussi tout de suite à ${plural(pending, 'doublon')} en attente. `}
          {choice !== 'both' && 'Les versions écartées ne sont pas effacées : tu peux les restaurer.'}
        </p>
      )}
      <button onClick={save} disabled={choice === saved}>Enregistrer ce choix</button>
      {message && <p role="status">{message}</p>}
      {error && <p className="alert" role="alert">{error}</p>}
    </fieldset>
  );
}

export function Settings({ state, onChange, onOpen }: Props & { onOpen: () => void }) {
  return (
    <main className="page">
      <h1>Paramètres</h1>
      <section className="card">
        {NAMES.map((name) => <PreferenceForm key={name} name={name} state={state} onChange={onChange} />)}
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
