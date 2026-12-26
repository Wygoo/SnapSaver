import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { clock, fullDate, monthLabel, plural, type PublicMemory } from './api.ts';
import { DeleteDialog } from './DeleteDialog.tsx';
import { closeMenus, Menu } from './Menu.tsx';
import { Viewer } from './Viewer.tsx';

type Row = { type: 'month'; label: string; count: number } | { type: 'photos'; start: number; items: PublicMemory[] };
const GAP = 4;
const MIN_WIDTH = 150;
const HEADER = 60;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Selected memories, in the order they were picked. */
function useSelection(memories: PublicMemory[]) {
  const [picked, setPicked] = useState<number[]>([]);
  // A memory may leave the gallery while it is selected.
  const selected = useMemo(() => {
    if (!picked.length) return [];
    const byId = new Map(memories.map((m) => [m.id, m]));
    return picked.flatMap((id) => byId.get(id) ?? []);
  }, [memories, picked]);
  const ranks = useMemo(() => new Map(selected.map((m, i) => [m.id, i + 1])), [selected]);
  const toggle = (id: number) => setPicked((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]));
  const clear = useCallback(() => setPicked([]), []);
  return { selected, ranks, toggle, clear };
}

interface Props { memories: PublicMemory[]; onImport: () => void; onChange: () => Promise<void> }

export function Gallery({ memories, onImport, onChange }: Props) {
  const [scroller, width] = useWidth();
  const [opened, setOpened] = useState<number | null>(null);
  const { selected, ranks, toggle, clear } = useSelection(memories);
  const [deleting, setDeleting] = useState<PublicMemory[] | null>(null);
  const selecting = selected.length > 0;
  const banner = useRef<HTMLDivElement>(null);
  const columns = Math.max(2, Math.floor((width + GAP) / (MIN_WIDTH + GAP)));
  const cell = (width - GAP * (columns - 1)) / columns;
  const rowHeight = (cell * 16) / 9 + GAP;

  const { rows, years } = useMemo(() => {
    const rows: Row[] = [];
    const years: { year: number; row: number }[] = [];
    for (let i = 0; i < memories.length;) {
      const label = monthLabel(memories[i]!.date);
      let end = i;
      while (end < memories.length && monthLabel(memories[end]!.date) === label) end++;
      const year = new Date(memories[i]!.date).getFullYear();
      if (years.at(-1)?.year !== year) years.push({ year, row: rows.length });
      rows.push({ type: 'month', label, count: end - i });
      for (; i < end; i += columns) rows.push({ type: 'photos', start: i, items: memories.slice(i, Math.min(i + columns, end)) });
      i = end;
    }
    return { rows, years };
  }, [memories, columns]);

  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (rows[i]!.type === 'month' ? HEADER : rowHeight),
    overscan: 3,
  });
  useEffect(() => { virtual.measure(); }, [virtual, rowHeight, rows]);

  // The banner pushes the grid down: scroll by the same height so that thumbnails stay under the pointer.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!selecting || !element) return;
    const height = banner.current!.offsetHeight;
    element.scrollTop += height;
    return () => { element.scrollTop -= height; };
  }, [selecting, scroller]);
  useEffect(() => {
    if (!selecting || deleting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('.menu:popover-open')) clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selecting, deleting, clear]);

  const close = useCallback(() => setOpened(null), []);
  const visible = virtual.getVirtualItems();
  const top = virtual.scrollOffset ?? 0;
  const firstRow = visible.find((v) => v.end > top + 2)?.index ?? 0;
  const currentYear = years.findLast((y) => y.row <= firstRow)?.year;

  return (
    <>
      {selecting && (
        <div className="selection" ref={banner} role="region" aria-label="Sélection">
          <Menu label="Options de la sélection" items={[{ label: 'Supprimer', danger: true, onSelect: () => setDeleting(selected) }]} />
          <span role="status">{plural(selected.length, 'média sélectionné', 'médias sélectionnés')}</span>
          <button onClick={clear}>Annuler</button>
        </div>
      )}
      <div className={selecting ? 'gallery selecting' : 'gallery'}>
        <div className="scroller" ref={scroller} tabIndex={-1} onScroll={closeMenus}>
          {memories.length === 0 && (
            <div className="center"><p>Ta galerie est vide.</p><button className="primary" onClick={onImport}>Importer mes memories</button></div>
          )}
          <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
            {width > 0 && visible.map((item) => {
              const row = rows[item.index]!;
              const style = { transform: `translateY(${item.start}px)`, height: item.size };
              if (row.type === 'month') {
                return <h2 key={item.key} className="line month" style={style}>{row.label} <small>{plural(row.count, 'memory', 'memories')}</small></h2>;
              }
              return (
                <div key={item.key} className="line photos" style={{ ...style, gap: GAP }}>
                  {row.items.map((m, i) => {
                    const rank = ranks.get(m.id);
                    const name = `${m.type === 'video' ? 'Vidéo' : 'Photo'} du ${fullDate(m.date)}`;
                    return (
                      <div key={m.id} className={rank ? 'thumb selected' : 'thumb'} style={{ width: cell, height: item.size - GAP }}>
                        <button className="open" aria-label={name} onClick={() => (selecting ? toggle(m.id) : setOpened(row.start + i))}>
                          <img src={`/files/thumb/${m.id}`} alt="" decoding="async" />
                          {m.duration !== null && <span className="duration">{clock(m.duration)}</span>}
                        </button>
                        <button className="pick" aria-pressed={rank !== undefined} aria-label={`Sélectionner : ${name}`} onClick={() => toggle(m.id)}>
                          <span>{rank}</span>
                        </button>
                        {!selecting && (
                          <Menu className="on-thumb" label={`Options : ${name}`}
                            items={[{ label: 'Supprimer', danger: true, onSelect: () => setDeleting([m]) }]} />
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
        <nav className="years" aria-label="Années">
          {years.map((y) => (
            <button key={y.year} aria-current={y.year === currentYear ? 'true' : undefined}
              onClick={() => virtual.scrollToIndex(y.row, { align: 'start' })}>{y.year}</button>
          ))}
        </nav>
        {opened !== null && memories[opened] && (
          <Viewer memories={memories} index={opened} onMove={setOpened} onClose={close} />
        )}
        {deleting && (
          <DeleteDialog memories={deleting} onClose={() => setDeleting(null)}
            onDone={async () => { await onChange(); clear(); setDeleting(null); }} />
        )}
      </div>
    </>
  );
}
