import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { monthLabel, plural, type PublicMemory } from './api.ts';
import { DeleteDialog } from './DeleteDialog.tsx';
import { Flashbacks } from './Flashbacks.tsx';
import { findFlashbacks } from './flashbacks.ts';
import { closeMenus } from './Menu.tsx';
import { SelectionBar } from './SelectionBar.tsx';
import { Thumb } from './Thumb.tsx';
import { useDeleteKey } from './useDeleteKey.ts';
import { useSelection } from './useSelection.ts';
import { Viewer } from './Viewer.tsx';

type Row = { type: 'flashbacks' } | { type: 'month'; label: string; count: number } | { type: 'photos'; start: number; items: PublicMemory[] };
const GAP = 4;
const MIN_WIDTH = 150;
const HEADER = 60;
const FLASHBACKS = 268; // the title and the cards, see .flashbacks in style.css
const HEIGHTS = { flashbacks: FLASHBACKS, month: HEADER };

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
  /** What is in full screen: a position in the gallery, or in the flashbacks. */
  const [opened, setOpened] = useState<{ index: number; flashback: boolean } | null>(null);
  const { selected, ranks, selecting, pick, clear, area } = useSelection(memories, scroller);
  const [deleting, setDeleting] = useState<PublicMemory[] | null>(null);
  useDeleteKey(selecting && !deleting && opened === null, () => setDeleting(selected));

  // The app may stay open past midnight. The page is drawn again every few seconds, with each new state,
  // and the day only changes once the viewer is closed.
  const [today, setToday] = useState(() => new Date().toDateString());
  useEffect(() => { if (opened === null) setToday(new Date().toDateString()); });
  const flashbacks = useMemo(() => findFlashbacks(memories, new Date(today)), [memories, today]);
  const flashbackItems = useMemo(() => flashbacks.flatMap((f) => f.items), [flashbacks]);

  const list = opened?.flashback ? flashbackItems : memories;
  // The last media may have just been deleted: show the one before it.
  const shown = opened === null ? -1 : Math.min(opened.index, list.length - 1);
  // Nothing left to show: the viewer is closed for good, not only hidden.
  useEffect(() => { if (opened !== null && shown < 0) setOpened(null); }, [opened, shown]);
  const columns = Math.max(2, Math.floor((width + GAP) / (MIN_WIDTH + GAP)));
  const cell = (width - GAP * (columns - 1)) / columns;
  const rowHeight = (cell * 16) / 9 + GAP;

  const hasFlashbacks = flashbacks.length > 0;
  const { rows, years } = useMemo(() => {
    const rows: Row[] = [];
    const years: { year: number; row: number }[] = [];
    if (hasFlashbacks) rows.push({ type: 'flashbacks' });
    for (let i = 0; i < memories.length;) {
      const label = monthLabel(memories[i]!.date);
      let end = i;
      while (end < memories.length && monthLabel(memories[end]!.date) === label) end++;
      const year = new Date(memories[i]!.date).getFullYear();
      if (years.at(-1)?.year !== year) years.push({ year, row: years.length ? rows.length : 0 }); // the first one includes the flashbacks
      rows.push({ type: 'month', label, count: end - i });
      for (; i < end; i += columns) rows.push({ type: 'photos', start: i, items: memories.slice(i, Math.min(i + columns, end)) });
      i = end;
    }
    return { rows, years };
  }, [memories, columns, hasFlashbacks]);

  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => {
      const { type } = rows[i]!;
      return type === 'photos' ? rowHeight : HEIGHTS[type];
    },
    overscan: 3,
  });
  useEffect(() => { virtual.measure(); }, [virtual, rowHeight, rows]);

  const close = useCallback(() => setOpened(null), []);
  const move = useCallback((index: number) => setOpened((current) => current && { ...current, index }), []);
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
              if (row.type === 'flashbacks') {
                return (
                  <section key={item.key} className="line" style={style} aria-label="Flashbacks">
                    <Flashbacks flashbacks={flashbacks} today={today} disabled={selecting}
                      onOpen={(m) => setOpened({ index: flashbackItems.indexOf(m), flashback: true })} />
                  </section>
                );
              }
              if (row.type === 'month') {
                return <h2 key={item.key} className="line month" style={style}><span>{row.label}</span> <small>{plural(row.count, 'média')}</small></h2>;
              }
              return (
                <div key={item.key} className="line photos" data-row style={{ ...style, gap: GAP }}>
                  {row.items.map((m, i) => (
                    <Thumb key={m.id} memory={m} rank={ranks.get(m.id)} selecting={selecting} onPick={pick}
                      style={{ width: cell, height: item.size - GAP }} onOpen={() => setOpened({ index: row.start + i, flashback: false })}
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
          <Viewer memories={list} index={shown} flashbackOn={opened?.flashback ? today : undefined} covered={deleting !== null} onMove={move}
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
