import { useId, useRef } from 'react';

export interface MenuItem { label: string; danger?: boolean; onSelect: () => void }

const WIDTH = 190;

/** The "⋮" button and its options. The native popover closes by itself on Escape or an outside click. */
export function Menu({ label, items, className = '' }: { label: string; items: MenuItem[]; className?: string }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  function place() {
    const { left, top, bottom } = button.current!.getBoundingClientRect();
    const height = items.length * 40 + 16;
    const style = list.current!.style;
    style.width = `${WIDTH}px`;
    style.left = `${Math.max(8, Math.min(left, window.innerWidth - WIDTH - 8))}px`;
    style.top = `${bottom + height > window.innerHeight ? top - height : bottom + 4}px`;
  }
  return (
    <>
      <button ref={button} type="button" className={`more ${className}`} aria-label={label} popoverTarget={id}>⋮</button>
      <div ref={list} id={id} popover="auto" className="menu" onBeforeToggle={(e) => { if (e.newState === 'open') place(); }}>
        {items.map((item) => (
          <button key={item.label} type="button" className={item.danger ? 'danger' : undefined}
            onClick={() => { list.current!.hidePopover(); item.onSelect(); }}>{item.label}</button>
        ))}
      </div>
    </>
  );
}

/** Fixed menus would float away from their button when the page behind them scrolls. */
export const closeMenus = () => document.querySelector<HTMLElement>('.menu:popover-open')?.hidePopover();
