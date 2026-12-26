import { useState } from 'react';
import { plural, post, type Preference, type State } from './api.ts';

interface Props { state: State; onChange: () => Promise<void> }

const CHOICES: { value: Preference; label: string }[] = [
  { value: 'with', label: 'Toujours garder la version avec textes et dessins' },
  { value: 'without', label: 'Toujours garder la version sans textes ni dessins' },
  { value: 'ask', label: 'Me laisser choisir à chaque fois' },
];

export function PreferenceForm({ state, onChange }: Props) {
  const [choice, setChoice] = useState<Preference>(state.preference ?? 'ask');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const automatic = choice !== 'ask';

  async function save() {
    setMessage('');
    setError('');
    try {
      const { settled } = await post<{ settled: number }>('/api/preferences', { textVariants: choice });
      setMessage(settled > 0 ? `Enregistré. ${plural(settled, 'doublon réglé', 'doublons réglés')}.` : 'Enregistré.');
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <fieldset>
      <legend>Quand une même photo existe avec et sans textes ou dessins</legend>
      {CHOICES.map(({ value, label }) => (
        <label key={value} className="check">
          <input type="radio" name="textVariants" checked={choice === value} onChange={() => { setChoice(value); setMessage(''); }} /> {label}
        </label>
      ))}
      {automatic && (
        <p className="muted">
          {state.textVariants > 0 && `S’applique aussi tout de suite à ${plural(state.textVariants, 'doublon')} en attente. `}
          Les versions écartées ne sont pas effacées : tu peux les restaurer.
        </p>
      )}
      <button onClick={save} disabled={choice === state.preference}>Enregistrer ce choix</button>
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
        <PreferenceForm state={state} onChange={onChange} />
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
