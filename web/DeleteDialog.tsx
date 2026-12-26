import { useEffect, useRef, useState } from 'react';
import { number, post, type PublicMemory } from './api.ts';

interface Props { memories: PublicMemory[]; onDone: () => Promise<void>; onClose: () => void }

export function DeleteDialog({ memories, onDone, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const many = memories.length > 1;
  const single = memories[0]!.type === 'video' ? 'cette vidéo' : 'cette photo';

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      await post('/api/memories/delete', { ids: memories.map((m) => m.id) });
      await onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <dialog ref={dialog} className="confirm" aria-labelledby="delete-title" onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}>
      <h2 id="delete-title">Supprimer {many ? `ces ${number(memories.length)} médias` : single} ?</h2>
      <p>
        {many ? 'Ils seront définitivement effacés' : 'Elle sera définitivement effacée'} de ta bibliothèque, et un nouvel import ne{' '}
        {many ? 'les' : 'la'} fera pas revenir. Tes zips Snapchat ne sont pas modifiés.
      </p>
      {error && <p className="alert" role="alert">{error}</p>}
      <div className="row end">
        <button onClick={onClose} disabled={busy}>Annuler</button>
        <button className="danger solid" onClick={confirm} disabled={busy}>
          {busy ? 'Suppression…' : many ? `Supprimer ${number(memories.length)} médias` : 'Supprimer'}
        </button>
      </div>
    </dialog>
  );
}
