import type { Iteration } from '../types.ts';
import { StatusPill } from './StatusPill.tsx';
import { button } from './ui.ts';

const flowLabels = { feature: 'Feature', defect_fix: 'Defect fix', brownfield: 'Brownfield' };

interface Props {
  iterations: Iteration[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  canCreate: boolean;
}

export function WorkQueueSidebar({ iterations, selectedId, onSelect, onNew, canCreate }: Props) {
  return (
    <aside aria-label="Work queue" className="w-full md:w-[240px] shrink-0 bg-surface border-b md:border-b-0 md:border-r border-border p-lg flex flex-col gap-lg">
      <div className="flex items-center justify-between gap-sm">
        <h2 className="font-label text-label text-foreground-muted uppercase">Work Queue</h2>
        <span className="font-mono text-mono text-foreground-muted tabular-nums">{iterations.length} {iterations.length === 1 ? 'item' : 'items'}</span>
      </div>
      <button type="button" className={button.secondary} disabled={!canCreate} onClick={onNew}>
        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
        <span>New iteration</span>
      </button>
      <ul className="flex flex-col gap-sm">
        {iterations.map((it) => (
          <li key={it.id}>
            <button type="button" aria-current={it.id === selectedId || undefined} onClick={() => onSelect(it.id)}
              className={`w-full text-left rounded-md p-md transition-colors duration-state-change border cursor-pointer flex flex-col gap-xs ${it.id === selectedId ? 'bg-primary-muted border-primary' : 'bg-surface hover:bg-surface-sunken border-border hover:border-border-strong'}`}>
              <span className="flex flex-wrap items-center justify-between gap-xs">
                <span className="font-mono text-mono tabular-nums text-foreground">{it.id}</span>
                <StatusPill state={it.state} />
              </span>
              <span className="font-body text-body-sm text-balance text-foreground">{it.title}</span>
              <span className="font-label text-label text-foreground-muted">{flowLabels[it.flow]}</span>
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
