// Scrollbars only show while they are used: scrolling, holding the bar, or pointing at the edge where it is.
// The fade itself is in style.css.
const IDLE = 1000; // ms without use before the bar fades
const EDGE = 24; // px from the edge where the pointer is looking for the bar

const timers = new Map<HTMLElement, number>();
let held: HTMLElement | null = null;

function show(element: HTMLElement) {
  element.dataset.bar = 'on';
  clearTimeout(timers.get(element));
  timers.set(element, window.setTimeout(() => {
    if (held === element && element.isConnected) return show(element);
    timers.delete(element);
    element.dataset.bar = 'off';
  }, IDLE));
}

/** The scrolling area whose bar is under or near the pointer. */
function nearBar(event: PointerEvent) {
  for (let element = event.target instanceof HTMLElement ? event.target : null; element; element = element.parentElement) {
    const vertical = element.scrollHeight > element.clientHeight;
    const horizontal = element.scrollWidth > element.clientWidth;
    if (!vertical && !horizontal) continue;
    const box = element.getBoundingClientRect();
    if ((vertical && box.right - event.clientX < EDGE) || (horizontal && box.bottom - event.clientY < EDGE)) {
      const { overflowX, overflowY } = getComputedStyle(element);
      if ((vertical && /auto|scroll/.test(overflowY)) || (horizontal && /auto|scroll/.test(overflowX))) return element;
    }
  }
  return null;
}

export function hideIdleScrollbars() {
  document.addEventListener('scroll', (event) => { if (event.target instanceof HTMLElement) show(event.target); }, { capture: true, passive: true });
  document.addEventListener('pointermove', (event) => {
    if (!event.buttons) held = null;
    const element = held ?? nearBar(event);
    if (element) show(element);
  }, { passive: true });
  document.addEventListener('pointerdown', (event) => {
    held = nearBar(event);
    if (held) show(held);
  }, { capture: true, passive: true });
  for (const end of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(end, () => { held = null; }, true);
}
