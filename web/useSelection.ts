import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react';

const EDGE = 80; // px from the top or bottom where a drag scrolls the page
const MAX_SPEED = 1500; // px per second

/** Adds to `base` everything between two items, in the direction of the gesture. */
export function addRange(base: number[], order: number[], from: number, to: number) {
  const [start, end] = [order.indexOf(from), order.indexOf(to)];
  if (start < 0 || end < 0) return base;
  const range = start <= end ? order.slice(start, end + 1) : order.slice(end, start + 1).reverse();
  const known = new Set(base);
  return [...base, ...range.filter((id) => !known.has(id))];
}

/**
 * Selects items one by one, by range with Shift, or by dragging over them.
 * Every thumbnail must carry its id in `data-id`; a row may carry `data-row` so that its empty part counts as its last one.
 */
export function useSelection<T extends { id: number }>(items: T[], scroller: RefObject<HTMLElement | null>) {
  const [picked, setPicked] = useState<number[]>([]);
  /** Where a range starts, and what was selected before it. */
  const anchor = useRef<{ id: number; base: number[] } | null>(null);
  const ignoreClick = useRef(false);
  const endDrag = useRef<(() => void) | null>(null);
  const latest = useRef({ order: [] as number[], picked });

  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  // An item may leave the list while it is selected.
  const selected = useMemo(() => picked.flatMap((id) => byId.get(id) ?? []), [byId, picked]);
  const ranks = useMemo(() => new Map(selected.map((item, i) => [item.id, i + 1])), [selected]);
  useLayoutEffect(() => { latest.current = { order: [...byId.keys()], picked: selected.map((item) => item.id) }; }, [byId, selected]);

  const clear = useCallback(() => {
    anchor.current = null;
    setPicked([]);
  }, []);
  const selectAll = useCallback(() => setPicked((ids) => [...new Set([...ids, ...latest.current.order])]), []);

  const pick = useCallback((id: number, range: boolean) => {
    const { order, picked: current } = latest.current;
    if (range && anchor.current && order.includes(anchor.current.id)) {
      return setPicked(addRange(anchor.current.base, order, anchor.current.id, id));
    }
    const next = current.includes(id) ? current.filter((other) => other !== id) : [...current, id];
    anchor.current = { id, base: next };
    setPicked(next);
  }, []);

  const onPointerDown = useCallback((event: PointerEvent) => {
    const target = event.target as Element;
    const first = target.closest<HTMLElement>('[data-id]');
    // A finger scrolls the page: dragging is for the mouse.
    if (!first || event.button !== 0 || event.shiftKey || event.pointerType !== 'mouse' || target.closest('.more, .menu')) return;
    const area = scroller.current!;
    const start = Number(first.dataset.id);
    const base = latest.current.picked;
    const origin = { x: event.clientX, y: event.clientY };
    let { x, y } = origin;
    let last = start;
    let dragging = false;
    let frame = 0;
    let before = performance.now();

    const update = () => {
      const box = area.getBoundingClientRect();
      const under = document.elementFromPoint(
        Math.min(Math.max(x, box.left + 1), box.left + area.clientWidth - 1), Math.min(Math.max(y, box.top + 1), box.bottom - 1));
      const cell = under?.closest<HTMLElement>('[data-id]') ?? under?.closest('[data-row]')?.lastElementChild as HTMLElement | null | undefined;
      const id = Number(cell?.dataset.id ?? last);
      if (id === last) return;
      dragging = true;
      last = id;
      setPicked(addRange(base, latest.current.order, start, id));
    };
    const tick = (now: number) => {
      const seconds = Math.min(0.1, Math.max(0, now - before) / 1000);
      before = now;
      const box = area.getBoundingClientRect();
      const depth = Math.max(-1, Math.min(1, y < box.top + EDGE ? (y - box.top - EDGE) / EDGE : y > box.bottom - EDGE ? (y - box.bottom + EDGE) / EDGE : 0));
      if (depth && (dragging || Math.abs(y - origin.y) > 8)) area.scrollTop += depth * MAX_SPEED * seconds;
      update();
      frame = requestAnimationFrame(tick);
    };
    const move = (e: globalThis.PointerEvent) => {
      if (!(e.buttons & 1)) return end();
      ({ clientX: x, clientY: y } = e);
      update();
    };
    const end = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      endDrag.current = null;
      if (!dragging) return;
      anchor.current = { id: start, base };
      // Releasing the button also sends a click, which must not open or toggle anything.
      ignoreClick.current = true;
      setTimeout(() => { ignoreClick.current = false; });
    };
    endDrag.current = end;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    frame = requestAnimationFrame(tick);
  }, [scroller]);
  useEffect(() => () => endDrag.current?.(), []);

  const onClickCapture = useCallback((event: MouseEvent) => {
    if (!ignoreClick.current) return;
    event.preventDefault();
    event.stopPropagation();
  }, []);

  const selecting = selected.length > 0;
  useEffect(() => {
    if (!selecting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('.menu:popover-open, dialog[open]')) clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selecting, clear]);

  return { selected, ranks, selecting, pick, clear, selectAll, area: { onPointerDown, onClickCapture } };
}
