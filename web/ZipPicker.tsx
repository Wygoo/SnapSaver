import { plural, type ZipSummary } from './api.ts';

const isNew = (zip: ZipSummary) => zip.state === 'readable' && zip.added > 0;

/** What the user needs to know about a zip before ticking it. */
function status({ state, media, added }: ZipSummary) {
  if (state === 'damaged') return { label: 'Illisible, à télécharger de nouveau', tone: 'bad' };
  if (state === 'other') return { label: 'Aucun média Snapchat dedans', tone: '' };
  if (!media) return { label: 'Seulement la liste des dates et des lieux', tone: '' };
  if (!added) return { label: 'Déjà importé', tone: 'done' };
  if (added === media) return { label: 'Pas encore importé', tone: 'new' };
  return { label: `Importé en partie, ${plural(added, 'nouveau média', 'nouveaux médias')}`, tone: 'new' };
}

interface Props { zips: ZipSummary[]; chosen: ReadonlySet<string>; onChoose: (chosen: Set<string>) => void }

export function ZipPicker({ zips, chosen, onChoose }: Props) {
  const fresh = zips.filter(isNew);
  const toggle = (name: string) => {
    const next = new Set(chosen);
    if (!next.delete(name)) next.add(name);
    onChoose(next);
  };
  return (
    <details className="zips" open>
      <summary>{plural(zips.length, 'zip trouvé', 'zips trouvés')}</summary>
      {fresh.length > 1 && (
        <button className="small" disabled={fresh.every((zip) => chosen.has(zip.name))}
          onClick={() => onChoose(new Set([...chosen, ...fresh.map((zip) => zip.name)]))}>
          Sélectionner les {fresh.length} zips à importer
        </button>
      )}
      {zips.map((zip) => {
        const { label, tone } = status(zip);
        return (
          <label key={zip.name} className="zip">
            <input type="checkbox" checked={chosen.has(zip.name)} disabled={zip.state !== 'readable'} onChange={() => toggle(zip.name)} />
            <span className="grow">{zip.name}{zip.media > 0 && <small>{plural(zip.media, 'média')}</small>}</span>
            <span className={`tag ${tone}`}>{label}</span>
          </label>
        );
      })}
      {fresh.length > 1 && <p className="muted">Coche tous les zips d’un même envoi : une photo et son texte sont parfois dans deux zips différents.</p>}
    </details>
  );
}
