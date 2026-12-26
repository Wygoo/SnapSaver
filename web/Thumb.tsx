import type { CSSProperties, ReactNode } from 'react';
import { clock, fullDate, type PublicMemory } from './api.ts';
import { Menu, type MenuItem } from './Menu.tsx';

interface Props {
  memory: Pick<PublicMemory, 'id' | 'type' | 'date' | 'duration'>;
  src?: string;
  /** Position in the selection, starting at 1. */
  rank: number | undefined;
  /** While selecting, a click anywhere picks the thumbnail. */
  selecting: boolean;
  onPick: (id: number, range: boolean) => void;
  onOpen?: () => void;
  menu?: MenuItem[];
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

export function Thumb({ memory, src = `/files/thumb/${memory.id}`, rank, selecting, onPick, onOpen, menu, className = '', style, children }: Props) {
  const name = `${memory.type === 'video' ? 'Vidéo' : 'Photo'} du ${fullDate(memory.date)}`;
  return (
    <div className={`thumb ${rank ? 'selected' : ''} ${className}`} data-id={memory.id} style={style}>
      <button className="open" aria-label={name}
        onClick={(e) => (selecting || e.shiftKey || !onOpen ? onPick(memory.id, e.shiftKey) : onOpen())}>
        <img src={src} alt="" decoding="async" loading="lazy" draggable={false} />
        {memory.duration !== null && <span className="duration">{clock(memory.duration)}</span>}
      </button>
      <button className="pick" aria-pressed={rank !== undefined} aria-label={`Sélectionner : ${name}`} onClick={(e) => onPick(memory.id, e.shiftKey)}>
        <span>{rank}</span>
      </button>
      {menu && !selecting && <Menu className="on-thumb" label={`Options : ${name}`} items={menu} />}
      {children}
    </div>
  );
}
