import { useRef, useState } from 'react';
import { plural, post, shortDate, type DeletedMemory, type State } from './api.ts';
import { Thumb } from './Thumb.tsx';
import { useModal } from './useModal.ts';
import { useSelection } from './useSelection.ts';

/** For each memory deleted earlier: true to import it again, false to ignore it. */
export type Decisions = ReadonlyMap<number, boolean>;
export const decideAll = (memories: DeletedMemory[], bringBack: boolean): Decisions => new Map(memories.map((m) => [m.id, bringBack]));

const IGNORE_ALL = 'Ne pas importer les médias supprimés manuellement précédemment';
const IMPORT_ALL = 'Importer tous les médias supprimés précédemment';

interface Props {
  memories: DeletedMemory[];
  state: State;
  onChange: () => Promise<void>;
  /** Called once every memory has an answer: the window has no button to close it halfway. */
  onDone: (decisions: Decisions) => void;
  /** Escape: nothing is decided. */
  onClose: () => void;
}

export function DeletedDialog({ memories, state, onChange, onDone, onClose }: Props) {
  const dialog = useModal();
  const body = useRef<HTMLDivElement>(null);
  const [decisions, setDecisions] = useState<Decisions>(new Map());
  const [asking, setAsking] = useState(state.preferences.deletedMemories === null);
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState('');
  const { selected, ranks, selecting, pick, clear, selectAll, area } = useSelection(memories, body);
  const left = memories.length - decisions.size;

  function decide(next: Decisions) {
    if (next.size === memories.length) onDone(next);
    else setDecisions(next);
  }
  function decideSelection(bringBack: boolean) {
    decide(new Map([...decisions, ...decideAll(selected, bringBack)]));
    clear();
  }
  async function answer(value: 'ignore' | 'import' | 'ask') {
    if (remember) {
      try {
        await post('/api/preferences', { name: 'deletedMemories', value });
        await onChange();
      } catch (e) {
        return setError((e as Error).message);
      }
    }
    if (value === 'ask') setAsking(false);
    else onDone(decideAll(memories, value === 'import'));
  }
  function cancel() {
    if (selecting) clear();
    else onClose();
  }

  return (
    <dialog ref={dialog} className={asking ? 'confirm' : 'window'} aria-labelledby="deleted-title" onCancel={(e) => { e.preventDefault(); cancel(); }}>
      <h2 id="deleted-title">{plural(memories.length, 'média supprimé auparavant', 'médias supprimés auparavant')}</h2>
      {error && <p className="alert" role="alert">{error}</p>}
      {asking ? (
        <>
          <p>
            {memories.length > 1 ? 'Tes zips contiennent des médias que tu as supprimés' : 'Tes zips contiennent un média que tu as supprimé'} de ta galerie. Que
            veux-tu en faire ?
          </p>
          <div className="stack">
            <button onClick={() => answer('ignore')}>{IGNORE_ALL}</button>
            <button onClick={() => answer('import')}>{IMPORT_ALL}</button>
            <button onClick={() => answer('ask')}>Me laisser choisir</button>
          </div>
          <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Ne plus me redemander</label>
        </>
      ) : (
        <>
          <p>
            Sélectionne des médias, puis choisis de les importer ou de les ignorer. Encore {plural(left, 'média')} à traiter.
          </p>
          <div className="row">
            <button onClick={() => decide(decideAll(memories, false))}>{IGNORE_ALL}</button>
            <button onClick={() => decide(decideAll(memories, true))}>{IMPORT_ALL}</button>
          </div>
          <div className="window-body selecting" ref={body} {...area}>
            <div className="thumbs">
              {memories.map((m) => {
                const decision = decisions.get(m.id);
                return (
                  <figure key={m.id}>
                    <Thumb memory={m} src={`/files/deleted/${m.id}`} rank={ranks.get(m.id)} selecting onPick={pick}
                      className={decision === false ? 'ignored' : ''}>
                      {decision !== undefined && <span className={decision ? 'decision yes' : 'decision'}>{decision ? 'À importer' : 'Ignoré'}</span>}
                    </Thumb>
                    <figcaption>{shortDate(m.date)}</figcaption>
                  </figure>
                );
              })}
            </div>
          </div>
          <div className="row window-foot">
            <button onClick={selecting ? clear : selectAll}>{selecting ? 'Annuler la sélection' : 'Tout sélectionner'}</button>
            <span className="grow" role="status">{selecting && plural(selected.length, 'média sélectionné', 'médias sélectionnés')}</span>
            <button disabled={!selecting} onClick={() => decideSelection(false)}>Ignorer</button>
            <button className="primary" disabled={!selecting} onClick={() => decideSelection(true)}>Importer</button>
          </div>
        </>
      )}
    </dialog>
  );
}
