import { useEffect, useState } from 'react';
import { fullDate, get, type PublicMemory } from './api.ts';
import { Media } from './Media.tsx';
import { useModal } from './useModal.ts';

/** Shows a discarded version next to the ones that were kept. */
export function CompareDialog({ memory, onClose }: { memory: PublicMemory; onClose: () => void }) {
  const dialog = useModal();
  const [kept, setKept] = useState<PublicMemory[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    get<PublicMemory[]>(`/api/memories/${memory.id}/duplicates`).then(setKept, (e: Error) => setError(e.message));
  }, [memory.id]);

  const version = (m: PublicMemory, label: string) => (
    <figure key={m.id}>
      <Media memory={m} overlay />
      <figcaption><strong>{label}</strong><br />{fullDate(m.date)}</figcaption>
    </figure>
  );
  return (
    <dialog ref={dialog} className="window" aria-labelledby="compare-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="window-head">
        <h2 id="compare-title">Doublon</h2>
        <button onClick={onClose}>Fermer</button>
      </div>
      {error && <p className="alert" role="alert">{error}</p>}
      <div className="window-body compare">
        {version(memory, 'Version écartée')}
        {kept?.map((m) => version(m, 'Version gardée'))}
        {kept?.length === 0 && <p>La version gardée n’est plus dans ta galerie.</p>}
      </div>
    </dialog>
  );
}
