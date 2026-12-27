import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { monthLabel, plural, type PublicMemory } from './api.ts';
import { DeleteDialog } from './DeleteDialog.tsx';
import { closeMenus } from './Menu.tsx';
import { SelectionBar } from './SelectionBar.tsx';
import { Thumb } from './Thumb.tsx';
import { useDeleteKey } from './useDeleteKey.ts';
import { useSelection } from './useSelection.ts';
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

interface Props { memories: PublicMemory[]; onImport: () => void; onChange: () => Promise<void> }

export function Gallery({ memories, onImport, onChange }: Props) {
  const [scroller, width] = useWidth();
  const [opened, setOpened] = useState<number | null>(null);
  const { selected, ranks, selecting, pick, clear, area } = useSelection(memories, scroller);
  const [deleting, setDeleting] = useState<PublicMemory[] | null>(null);
  useDeleteKey(selecting && !deleting && opened === null, () => setDeleting(selected));
  // The last media may have just been deleted: show the one before it.
  const shown = opened === null ? -1 : Math.min(opened, memories.length - 1);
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

  const close = useCallback(() => setOpened(null), []);
  const visible = virtual.getVirtualItems();
  const top = virtual.scrollOffset ?? 0;
  const firstRow = visible.find((v) => v.end > top + 2)?.index ?? 0;
  const currentYear = years.findLast((y) => y.row <= firstRow)?.year;

  return (
    <>
      {selecting && (
        <SelectionBar count={selected.length} scroller={scroller} onCancel={clear}
          items={[{ label: 'Supprimer', danger: true, onSelect: () => setDeleting(selected) }]} />
      )}
      <div className={selecting ? 'gallery selecting' : 'gallery'}>
        <div className="scroller" ref={scroller} tabIndex={-1} onScroll={closeMenus} {...area}>
          {memories.length === 0 && (
            <div className="center"><p>Ta galerie est vide.</p><button className="primary" onClick={onImport}>Importer mes médias</button></div>
          )}
          <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
            {width > 0 && visible.map((item) => {
              const row = rows[item.index]!;
              const style = { transform: `translateY(${item.start}px)`, height: item.size };
              if (row.type === 'month') {
                return <h2 key={item.key} className="line month" style={style}><span>{row.label}</span> <small>{plural(row.count, 'média')}</small></h2>;
              }
              return (
                <div key={item.key} className="line photos" data-row style={{ ...style, gap: GAP }}>
                  {row.items.map((m, i) => (
                    <Thumb key={m.id} memory={m} rank={ranks.get(m.id)} selecting={selecting} onPick={pick}
                      style={{ width: cell, height: item.size - GAP }} onOpen={() => setOpened(row.start + i)}
                      menu={[{ label: 'Supprimer', danger: true, onSelect: () => setDeleting([m]) }]} />
                  ))}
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
        {shown >= 0 && (
          <Viewer memories={memories} index={shown} covered={deleting !== null} onMove={setOpened}
            onDelete={(m) => setDeleting([m])} onClose={close} />
        )}
        {deleting && (
          <DeleteDialog memories={deleting} onClose={() => setDeleting(null)}
            onDone={async () => { await onChange(); clear(); setDeleting(null); }} />
        )}
      </div>
    </>
  );
}
