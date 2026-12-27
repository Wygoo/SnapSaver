import { useState } from 'react';
import { post, type State } from './api.ts';

type Status = NonNullable<NonNullable<State['desktop']>['update']>;
const TEXTS: Record<Status['stage'], { text: (update: Status) => string; button?: string }> = {
  available: { text: ({ version }) => `La version ${version} est disponible.`, button: 'Mettre à jour' },
  manual: { text: ({ version }) => `La version ${version} est disponible. Télécharge-la, puis remplace l’ancienne application.`, button: 'Télécharger' },
  downloading: { text: ({ percent }) => `Téléchargement de la mise à jour : ${percent} %. L’application redémarrera toute seule.` },
  ready: { text: ({ version }) => `La version ${version} est prête.`, button: 'Redémarrer et installer' },
  failed: { text: () => 'La mise à jour n’a pas pu être téléchargée. Vérifie ta connexion à Internet.', button: 'Réessayer' },
};

/** The line shown on every page when a new version of the installed app exists. */
export function Update({ update, importing, onChange }: { update: Status; importing: boolean; onChange: () => Promise<void> }) {
  const [error, setError] = useState('');
  const { text, button } = TEXTS[update.stage];
  async function install() {
    setError('');
    try {
      await post('/api/update');
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="update" role="status">
      <span>{error || text(update)}</span>
      {button && <button disabled={importing} title={importing ? 'Attends la fin de l’import' : undefined} onClick={install}>{button}</button>}
    </div>
  );
}
