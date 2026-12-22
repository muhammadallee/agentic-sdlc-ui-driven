import { useState } from 'react';
import type { Iteration, Workspace } from '../types.ts';
import { StatusPill } from './StatusPill.tsx';
import { button } from './ui.ts';

export const flowLabels = { feature: 'Feature', defect_fix: 'Defect fix', brownfield: 'Brownfield' };
const KEY = 'work-queue';

interface Props {
  iterations: Iteration[];
  workspaces: Workspace[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  /** Present for someone who may import. */
  onImport?: (() => void) | undefined;
  /** On the live flow it makes room for the graph: folded each time a person arrives, until they open it there. */
  folded: boolean;
  canCreate: boolean;
}

/** Every iteration, newest first under its workspace. It folds away for more room, and starts folded on a phone and on the live flow. */
export function WorkQueueSidebar({ iterations, workspaces, selectedId, onSelect, onNew, onImport, folded, canCreate }: Props) {
  const [visible, setVisible] = useState(() => !folded && window.localStorage.getItem(KEY) !== 'hidden' && window.innerWidth >= 768);
  const toggle = () => {
    // A phone and the live flow always start folded, so only the choice made elsewhere on a wide window is kept.
    if (!folded && window.innerWidth >= 768) window.localStorage.setItem(KEY, visible ? 'hidden' : 'shown');
    setVisible(!visible);
  };
  const groups = workspaces.map((w) => ({ ...w, items: iterations.filter((i) => i.workspace_id === w.id).reverse() })).filter((g) => g.items.length > 0).reverse();
  return (
    <div className="relative shrink-0 flex flex-col md:flex-row">
      <button type="button" className="md:hidden flex items-center justify-between gap-sm bg-surface border-b border-border px-lg py-md font-label text-label text-foreground cursor-pointer" aria-expanded={visible} onClick={toggle}>
        <span>Work queue, {iterations.length} {iterations.length === 1 ? 'item' : 'items'}</span>
        <span className={`material-symbols-outlined text-[18px] transition-transform ${visible ? 'rotate-180' : ''}`} aria-hidden="true">expand_more</span>
      </button>
      {visible && (
        <aside aria-label="Work queue" className="w-full md:w-[240px] min-[1700px]:w-[280px] bg-surface border-b md:border-b-0 md:border-r border-border">
          <div className="md:sticky md:top-14 md:max-h-[calc(100vh-56px)] md:overflow-y-auto p-lg flex flex-col gap-lg">
            <div className="flex items-center justify-between gap-sm">
              <h2 className="font-label text-label text-foreground-muted uppercase">Work Queue</h2>
              <span className="font-mono text-mono text-foreground-muted tabular-nums">{iterations.length} {iterations.length === 1 ? 'item' : 'items'}</span>
            </div>
            <button type="button" className={button.secondary} disabled={!canCreate} onClick={onNew}>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
              <span>New iteration</span>
            </button>
            {onImport && <button type="button" className={button.secondary} onClick={onImport}><span className="material-symbols-outlined text-[16px]" aria-hidden="true">upload</span>Import package</button>}
            {groups.map((group) => (
              <section key={group.id} aria-label={group.name} className="flex flex-col gap-sm">
                <h3 className="font-label text-label text-foreground break-words">{group.name}</h3>
                <ul className="flex flex-col gap-sm">
                  {group.items.map((it) => (
                    <li key={it.id}>
                      <button type="button" aria-current={it.id === selectedId || undefined} onClick={() => onSelect(it.id)}
                        className={`w-full text-left rounded-md p-md transition-colors duration-state-change border cursor-pointer flex flex-col gap-xs ${it.id === selectedId ? 'bg-primary-muted border-primary' : 'bg-surface hover:bg-surface-sunken border-border hover:border-border-strong'}`}>
                        <span className="flex flex-wrap items-center justify-between gap-xs">
                          <span className="font-mono text-mono tabular-nums text-foreground">{it.id}</span>
                          <StatusPill state={it.state} />
                        </span>
                        <span className="font-body text-body-sm text-balance text-foreground break-words">{it.title}</span>
                        <span className="font-label text-label text-foreground-muted">{flowLabels[it.flow]}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </aside>
      )}
      <div className="hidden md:block relative w-0">
        <div className="sticky top-[50vh] -translate-y-1/2 z-20 w-3.5">
          <button type="button" aria-label={visible ? 'Fold the work queue away' : 'Show the work queue'} aria-expanded={visible} onClick={toggle}
            className="w-3.5 h-12 rounded-r-md bg-surface hover:bg-primary hover:text-on-primary text-foreground-muted border border-l-0 border-border-strong shadow-sm inline-flex items-center justify-center transition-colors duration-state-change cursor-pointer">
            <svg viewBox="0 0 8 14" className={`w-2 h-3.5 fill-current ${visible ? 'rotate-180' : ''}`} aria-hidden="true"><polygon points="1.5,1.5 6.5,7 1.5,12.5" /></svg>
          </button>
        </div>
      </div>
    </div>
  );
}
