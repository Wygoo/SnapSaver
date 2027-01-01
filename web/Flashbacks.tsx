import { dayLabel, plural, yearsAgo, type PublicMemory } from './api.ts';
import type { Flashback } from './flashbacks.ts';

interface Props { flashbacks: Flashback<PublicMemory>[]; today: string; disabled: boolean; onOpen: (memory: PublicMemory) => void }

/** One card per earlier year, above the gallery. */
export function Flashbacks({ flashbacks, today, disabled, onOpen }: Props) {
  return (
    <>
      <h2 className="flashbacks-title">Flashbacks <small>{dayLabel(today)}</small></h2>
      <div className="flashbacks">
        {flashbacks.map(({ years, items }) => (
          <button key={years} className="flashback" disabled={disabled} onClick={() => onOpen(items[0]!)}>
            <img src={`/files/thumb/${items[0]!.id}`} alt="" decoding="async" draggable={false} />
            <span><strong>{yearsAgo(years)}</strong>{plural(items.length, 'média')}</span>
          </button>
        ))}
      </div>
    </>
  );
}
