import { useState } from 'react';
import { plural, post, type Preference, type State } from './api.ts';

interface Props { state: State; onChange: () => Promise<void> }

const CHOICES: { value: Preference; label: string }[] = [
  { value: 'avec', label: 'Toujours garder la version avec textes et dessins' },
  { value: 'sans', label: 'Toujours garder la version sans textes ni dessins' },
  { value: 'demander', label: 'Me laisser choisir à chaque fois' },
];

export function PreferenceForm({ state, onChange }: Props) {
  const [choice, setChoice] = useState<Preference>(state.preference ?? 'demander');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const automatic = choice !== 'demander';

  async function save() {
    setMessage('');
    setError('');
    try {
      const { regles } = await post<{ regles: number }>('/api/preferences', { doublonsTexte: choice });
      setMessage(regles > 0 ? `Enregistré. ${plural(regles, 'doublon réglé', 'doublons réglés')}.` : 'Enregistré.');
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
          <input type="radio" name="doublonsTexte" checked={choice === value} onChange={() => { setChoice(value); setMessage(''); }} /> {label}
        </label>
      ))}
      {automatic && (
        <p className="muted">
          {state.doublonsTexte > 0 && `S’applique aussi tout de suite à ${plural(state.doublonsTexte, 'doublon')} en attente. `}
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
