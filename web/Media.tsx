import { useEffect, useState, type ReactNode } from 'react';
import { get, post, type PublicMemory } from './api.ts';

/** A reassembled memory: the media, with its texts and drawings laid exactly on top. */
export function Media({ memory, overlay, autoPlay = false, children }: { memory: PublicMemory; overlay: boolean; autoPlay?: boolean; children?: ReactNode }) {
  const [conversion, setConversion] = useState(memory.conversion);
  const [problem, setProblem] = useState(false);
  const waiting = conversion === 'pending';

  // Opening a video that is not converted yet moves it to the front of the queue.
  useEffect(() => {
    if (!waiting) return;
    let alive = true;
    post(`/api/memories/${memory.id}/prioritize`).catch(() => {});
    const timer = setInterval(async () => {
      const fresh = await get<PublicMemory>(`/api/memories/${memory.id}`).catch(() => null);
      if (alive && fresh) setConversion(fresh.conversion);
    }, 800);
    return () => { alive = false; clearInterval(timer); };
  }, [memory.id, waiting]);

  const src = `/files/media/${memory.id}`;
  const ratio = memory.width / memory.height;
  return (
    <div className="media" style={{ aspectRatio: ratio, '--ratio': ratio } as React.CSSProperties}>
      {memory.type === 'photo' && <img src={src} alt="" onError={() => setProblem(true)} />}
      {memory.type === 'video' && (waiting
        ? <img src={`/files/thumb/${memory.id}`} alt="" />
        : <video src={src} controls autoPlay={autoPlay} loop playsInline onError={() => setProblem(true)} />)}
      {memory.hasOverlay && overlay && !(memory.type === 'video' && waiting) && <img className="overlay" src={`/files/overlay/${memory.id}`} alt="" />}
      {waiting && <p className="notice" role="status">Préparation de la vidéo…</p>}
      {problem && <p className="notice" role="alert">Ce fichier ne peut pas être lu.</p>}
      {children}
    </div>
  );
}
