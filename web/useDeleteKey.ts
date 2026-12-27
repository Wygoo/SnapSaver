import { useEffect, useRef } from 'react';

/** Calls `action` when the user presses Delete, as long as `active` is true. */
export function useDeleteKey(active: boolean, action: () => void) {
  const latest = useRef(action);
  useEffect(() => { latest.current = action; });
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Delete' || event.repeat || document.querySelector('.menu:popover-open')) return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
}
