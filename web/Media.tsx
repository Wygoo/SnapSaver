import { useEffect, useState } from 'react';
import { get, post, type PublicMemory } from './api.ts';

/** Une memory reconstituée : le média, avec ses textes et dessins posés exactement dessus. */
export function Media({ memory, overlay, autoPlay = false }: { memory: PublicMemory; overlay: boolean; autoPlay?: boolean }) {
  const [conversion, setConversion] = useState(memory.conversion);
  const [problem, setProblem] = useState(false);
  const waiting = conversion === 'attente';

  // Ouvrir une vidéo pas encore convertie la fait passer en premier.
  useEffect(() => {
    if (!waiting) return;
    let alive = true;
    post(`/api/memories/${memory.id}/prioriser`).catch(() => {});
    const timer = setInterval(async () => {
      const fresh = await get<PublicMemory>(`/api/memories/${memory.id}`).catch(() => null);
      if (alive && fresh) setConversion(fresh.conversion);
    }, 800);
    return () => { alive = false; clearInterval(timer); };
  }, [memory.id, waiting]);

  const src = `/fichiers/media/${memory.id}`;
  const ratio = memory.largeur / memory.hauteur;
  return (
    <div className="media" style={{ aspectRatio: ratio, '--ratio': ratio } as React.CSSProperties}>
      {memory.type === 'photo' && <img src={src} alt="" onError={() => setProblem(true)} />}
      {memory.type === 'video' && (waiting
        ? <img src={`/fichiers/miniature/${memory.id}`} alt="" />
        : <video src={src} controls autoPlay={autoPlay} loop playsInline onError={() => setProblem(true)} />)}
      {memory.calque && overlay && !(memory.type === 'video' && waiting) && <img className="overlay" src={`/fichiers/calque/${memory.id}`} alt="" />}
      {waiting && <p className="notice" role="status">Préparation de la vidéo…</p>}
      {problem && <p className="notice" role="alert">Ce fichier ne peut pas être lu.</p>}
    </div>
  );
}
