import { useLayoutEffect, useRef, type RefObject } from 'react';
import { plural } from './api.ts';
import type { MenuItem } from './Menu.tsx';

interface Props { count: number; items: MenuItem[]; scroller: RefObject<HTMLElement | null>; onCancel: () => void }

/** Shown above a grid while something is selected. */
export function SelectionBar({ count, items, scroller, onCancel }: Props) {
  const bar = useRef<HTMLDivElement>(null);
  // The bar pushes the grid down: scroll by the same height so that thumbnails stay under the pointer.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const height = bar.current!.offsetHeight;
    element.scrollTop += height;
    return () => { element.scrollTop -= height; };
  }, [scroller]);
  return (
    <div className="selection" ref={bar} role="region" aria-label="Sélection">
      <span role="status">{plural(count, 'média sélectionné', 'médias sélectionnés')}</span>
      {items.map((item) => (
        <button key={item.label} className={item.danger ? 'danger' : undefined} onClick={item.onSelect}>{item.label}</button>
      ))}
      <button className="quiet" onClick={onCancel}>Annuler</button>
    </div>
  );
}
