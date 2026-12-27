import { useEffect, useState } from 'react';
import { fullDate, get, post, type PublicMemory } from './api.ts';
import { Media } from './Media.tsx';
import { useDeleteKey } from './useDeleteKey.ts';
import { useModal } from './useModal.ts';

interface Props {
  memories: PublicMemory[];
  index: number;
  /** Another window is open above: the keyboard belongs to it. */
  covered: boolean;
  onMove: (index: number) => void;
  onDelete: (memory: PublicMemory) => void;
  onClose: () => void;
}

export function Viewer({ memories, index, covered, onMove, onDelete, onClose }: Props) {
  const dialog = useModal();
  const [overlay, setOverlay] = useState(true);
  const [error, setError] = useState('');
  const memory = memories[index]!;

  useEffect(() => setError(''), [memory.id]);
  useDeleteKey(!covered, () => onDelete(memory));
  useEffect(() => {
    if (covered) return;
    const onKey = (event: KeyboardEvent) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step || !memories[index + step]) return;
      event.preventDefault(); // otherwise the arrow also seeks in the video
      onMove(index + step);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [covered, index, memories, onMove]);

  // A photo is saved as it is shown. Texts cannot be added to a video without encoding it again.
  const plainVideo = memory.type === 'video' && memory.hasOverlay;
  const reveal = () => post(`/api/memories/${memory.id}/reveal`).then(() => setError(''), (e: Error) => setError(e.message));

  return (
    <dialog ref={dialog} className="viewer" aria-label="Média en plein écran" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="viewer-bar">
        <div>
          <strong>{fullDate(memory.date)}</strong>
          {memory.lat !== null && <Place key={memory.id} memory={memory} />}
          {memory.type === 'video' && !memory.hasAudio && <span className="muted">Vidéo sans son</span>}
        </div>
        <div className="row">
          {memory.hasOverlay && <button onClick={() => setOverlay(!overlay)}>{overlay ? 'Masquer textes et dessins' : 'Afficher textes et dessins'}</button>}
          <a className="button" download href={`/files/copy/${memory.id}?texts=${overlay ? 1 : 0}`}>
            {plainVideo ? 'Enregistrer sans les textes' : 'Enregistrer'}
          </a>
          <button onClick={reveal}>Ouvrir le dossier</button>
          <button className="danger" onClick={() => onDelete(memory)}>Supprimer</button>
          <button onClick={onClose}>Fermer</button>
        </div>
      </div>
      {error && <p className="alert" role="alert">{error}</p>}
      <div className="stage">
        <button className="arrow" disabled={index === 0} onClick={() => onMove(index - 1)} aria-label="Média précédent">‹</button>
        <Media key={memory.id} memory={memory} overlay={overlay} autoPlay />
        <button className="arrow" disabled={index === memories.length - 1} onClick={() => onMove(index + 1)} aria-label="Média suivant">›</button>
      </div>
    </dialog>
  );
}

/** Town, region and country, or nothing when they are unknown. */
function Place({ memory }: { memory: PublicMemory }) {
  const [place, setPlace] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    get<{ place: string | null }>(`/api/memories/${memory.id}/place`).then((r) => { if (alive) setPlace(r.place); }, () => {});
    return () => { alive = false; };
  }, [memory.id]);
  return place && <span>{place}{memory.uncertainPlace && ' (incertain)'}</span>;
}
