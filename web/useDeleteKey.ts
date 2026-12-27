import { useEffect, useRef } from 'react';

/** The Delete key of a Mac keyboard sends Backspace. */
const KEYS = navigator.platform.startsWith('Mac') ? ['Delete', 'Backspace'] : ['Delete'];

/** Calls `action` when the user presses Delete, as long as `active` is true. */
export function useDeleteKey(active: boolean, action: () => void) {
  const latest = useRef(action);
  useEffect(() => { latest.current = action; });
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (!KEYS.includes(event.key) || event.repeat || document.querySelector('.menu:popover-open')) return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
}
