import { useEffect, useState } from 'react';
import { fullDate, get, type PublicMemory } from './api.ts';
import { Media } from './Media.tsx';
import { useModal } from './useModal.ts';

interface Props { memories: PublicMemory[]; index: number; onMove: (index: number) => void; onClose: () => void }

export function Viewer({ memories, index, onMove, onClose }: Props) {
  const dialog = useModal();
  const [overlay, setOverlay] = useState(true);
  const memory = memories[index]!;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step || !memories[index + step]) return;
      event.preventDefault(); // otherwise the arrow also seeks in the video
      onMove(index + step);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [index, memories, onMove]);

  return (
    <dialog ref={dialog} className="viewer" aria-label="Memory en plein écran" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="viewer-bar">
        <div>
          <strong>{fullDate(memory.date)}</strong>
          {memory.lat !== null && <Place key={memory.id} memory={memory} />}
          {memory.type === 'video' && !memory.hasAudio && <span className="muted">Vidéo sans son</span>}
        </div>
        <div className="row">
          {memory.hasOverlay && <button onClick={() => setOverlay(!overlay)}>{overlay ? 'Masquer textes et dessins' : 'Afficher textes et dessins'}</button>}
          <button onClick={onClose}>Fermer</button>
        </div>
      </div>
      <div className="stage">
        <button className="arrow" disabled={index === 0} onClick={() => onMove(index - 1)} aria-label="Précédente">‹</button>
        <Media key={memory.id} memory={memory} overlay={overlay} autoPlay />
        <button className="arrow" disabled={index === memories.length - 1} onClick={() => onMove(index + 1)} aria-label="Suivante">›</button>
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
