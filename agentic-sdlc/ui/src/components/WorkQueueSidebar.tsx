import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { askedQuestions, currentStep, needsPerson } from '../flow.ts';
import type { Iteration, Workspace } from '../types.ts';
import { StatusPill } from './StatusPill.tsx';
import { button } from './ui.ts';

export const flowLabels = { feature: 'Feature', defect_fix: 'Fix', brownfield: 'Brownfield' };
const KEY = 'work-queue';

const GROUPS = [
  { id: 'you', name: 'Needs you' }, { id: 'working', name: 'In progress' }, { id: 'waiting', name: 'Not started' }, { id: 'paused', name: 'Paused' },
  { id: 'away', name: 'Handed off' }, { id: 'completed', name: 'Completed' }, { id: 'canceled', name: 'Canceled' },
] as const;
type GroupId = (typeof GROUPS)[number]['id'];
function groupOf(i: Iteration): GroupId {
  if (i.state === 'COMPLETED' || i.state === 'MERGED') return 'completed';
  if (i.state === 'CANCELED') return 'canceled';
  if (i.handed_off_at) return 'away';
  if (needsPerson(i)) return 'you';
  if (i.state === 'PAUSED') return 'paused';
  return i.state === 'DRAFT' || i.state === 'READY' ? 'waiting' : 'working';
}

/** What it waits for, in one sentence. */
function next(i: Iteration): string {
  if (i.handed_off_at) return 'Continues on another computer.';
  switch (i.state) {
    case 'WAITING_GATE': return `Review ${i.gate?.id ?? ''} needs a decision.`;
    case 'WAITING_CLARIFICATION': return i.waiting_for === 'build_setup' ? 'The build waits to be prepared and started.' : i.waiting_for === 'existing_tables' ? 'The existing tables wait to be read and approved.' : i.waiting_for === 'service_decision' ? 'Which service the work belongs in is waiting to be decided.' : i.waiting_for === 'architecture_selection' ? 'The architecture is waiting to be chosen.' : `${askedQuestions(i).filter((q) => !q.answer).length} questions are waiting for an answer.`;
    case 'BLOCKED': return `Stopped: ${i.blocker ?? 'it needs a person.'}`;
    case 'MANUAL_FIX_REQUIRED': return 'Verification still fails, and the code needs a person.';
    case 'REAPPROVAL_REQUIRED': return 'Something that was approved has changed.';
    case 'READY': case 'DRAFT': return 'Not started yet.';
    case 'PAUSED': return 'Paused.';
    case 'COMPLETED': case 'MERGED': return 'Finished.';
    case 'CANCELED': return 'Canceled.';
    default: return 'Working.';
  }
}

interface Looked { iteration: Iteration; left: number; top: number }
/** Shown beside the item under the mouse. The page of the iteration says the same and more. */
function About({ iteration: i, left, top, workspace }: Looked & { workspace: string }) {
  const rows: [string, string][] = [
    ['Workspace', workspace], ['Type', `${flowLabels[i.flow]}${i.mode === 'live' ? ', live' : ''}`], ['Stage', i.state === 'CANCELED' ? 'Canceled' : currentStep(i).name],
    ...(i.scope ? [['Builds', { both: 'Backend and frontend', backend: 'Backend only', frontend: 'Frontend only' }[i.scope.builds]] as [string, string]] : []),
    ['Reviews decided', Object.keys(i.gates).join(', ') || 'None yet'], ['Last change', new Date(i.updated_at).toLocaleString()],
  ];
  return (
    <div data-testid="about-iteration" aria-hidden="true" style={{ left, top: Math.max(64, Math.min(top, window.innerHeight - 340)) }} className="hidden md:block fixed z-40 w-80 pointer-events-none bg-surface-raised border border-border-strong rounded-lg shadow-lg p-lg">
      <p className="font-h3 text-h3 text-foreground break-words line-clamp-2">{i.title}</p>
      <p className="font-body text-body-sm text-foreground mt-xs break-words line-clamp-3">{next(i)}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-md gap-y-xs font-body text-body-sm border-t border-border mt-md pt-md">
        {rows.map(([name, value]) => <div key={name} className="contents"><dt className="text-foreground-muted">{name}</dt><dd className="text-foreground break-words min-w-0">{value}</dd></div>)}
      </dl>
      <p className="font-body text-body-sm text-foreground-muted border-t border-border mt-md pt-md line-clamp-3 break-words">{i.requirements}</p>
    </div>
  );
}

interface Props {
  iterations: Iteration[];
  workspaces: Workspace[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  /** Present for someone who may import. */
  onImport?: (() => void) | undefined;
  /** On the visual flow it makes room for the graph: folded each time a person arrives, until they open it there. */
  folded: boolean;
  canCreate: boolean;
}

/** Every iteration, by what is happening to it and newest first. What is over stays closed until someone opens it. The queue folds away for more room, and starts folded on a phone and on the visual flow. */
export function WorkQueueSidebar({ iterations, workspaces, selectedId, onSelect, onNew, onImport, folded, canCreate }: Props) {
  const [visible, setVisible] = useState(() => !folded && window.localStorage.getItem(KEY) !== 'hidden' && window.innerWidth >= 768);
  const toggle = () => {
    // A phone and the visual flow always start folded, so only the choice made elsewhere on a wide window is kept.
    if (!folded && window.innerWidth >= 768) window.localStorage.setItem(KEY, visible ? 'hidden' : 'shown');
    setVisible(!visible);
  };
  const [closed, setClosed] = useState<ReadonlySet<GroupId>>(new Set(['away', 'completed', 'canceled']));
  const fold = (id: GroupId) => { const now = new Set(closed); if (!now.delete(id)) now.add(id); setClosed(now); };
  const [looked, setLooked] = useState<Looked | null>(null);
  const look = (iteration: Iteration, item: HTMLElement) => { const box = item.getBoundingClientRect(); setLooked({ iteration, left: box.right + 12, top: box.top }); };
  const nameOf = (i: Iteration) => workspaces.find((w) => w.id === i.workspace_id)?.name ?? 'Unknown workspace';
  const groups = GROUPS.map((g) => ({ ...g, items: iterations.filter((i) => groupOf(i) === g.id).reverse() })).filter((g) => g.items.length > 0);
  return (
    <div className="relative shrink-0 flex flex-col md:flex-row">
      <button type="button" className="md:hidden flex items-center justify-between gap-sm bg-surface border-b border-border px-lg py-md font-label text-label text-foreground cursor-pointer" aria-expanded={visible} onClick={toggle}>
        <span>Work queue, {iterations.length} {iterations.length === 1 ? 'item' : 'items'}</span>
        <span className={`material-symbols-outlined text-[18px] transition-transform ${visible ? 'rotate-180' : ''}`} aria-hidden="true">expand_more</span>
      </button>
      {visible && (
        <aside aria-label="Work queue" data-work-queue className="w-full md:w-[240px] min-[1700px]:w-[280px] bg-surface border-b md:border-b-0 md:border-r border-border">
          <div className="md:sticky md:top-14 md:max-h-[calc(100vh-56px)] md:overflow-y-auto p-lg flex flex-col gap-lg">
            <h2 className="font-h3 text-h3 text-foreground">Work queue</h2>
            <button type="button" className={button.secondary} disabled={!canCreate} onClick={onNew}>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
              <span>New iteration</span>
            </button>
            {onImport && <button type="button" className={button.secondary} onClick={onImport}><span className="material-symbols-outlined text-[16px]" aria-hidden="true">upload</span>Import package</button>}
            {groups.map((group) => {
              const open = group.items.length > 0 && !closed.has(group.id);
              return (
                <section key={group.id} aria-label={group.name} className="flex flex-col gap-sm">
                  <h3>
                    <button type="button" aria-expanded={open} onClick={() => fold(group.id)} className="w-full flex items-center gap-xs rounded-sm font-label text-label text-foreground cursor-pointer">
                      <ChevronRight size={14} aria-hidden="true" className={`shrink-0 text-foreground-muted transition-transform duration-state-change ${open ? 'rotate-90' : ''}`} />
                      <span>{group.name}</span>
                      <span className={`inline-flex items-center justify-center min-w-5 h-5 px-xs rounded-full font-label text-label tabular-nums ${group.id === 'you' ? 'bg-accent-muted text-on-accent-muted' : 'bg-surface-sunken text-foreground-muted'}`}>{group.items.length}</span>
                    </button>
                  </h3>
                  {open && (
                    <ul className="flex flex-col gap-sm">
                      {group.items.map((it) => (
                        <li key={it.id}>
                          <button type="button" aria-current={it.id === selectedId || undefined} onClick={() => onSelect(it.id)} aria-describedby={`queue-${it.id}`} onMouseEnter={(e) => look(it, e.currentTarget)} onMouseLeave={() => setLooked(null)}
                            className={`w-full text-left rounded-md p-md transition-colors duration-state-change border cursor-pointer flex flex-col gap-xs ${it.id === selectedId ? 'bg-primary-muted border-primary' : 'bg-surface hover:bg-surface-sunken border-border hover:border-border-strong'}`}>
                            <span className="flex flex-wrap items-center justify-between gap-xs">
                              <span className="font-mono text-mono tabular-nums text-foreground">{it.id}</span>
                              <StatusPill state={it.state} />
                            </span>
                            <span className="font-body text-body-sm text-balance text-foreground break-words">{it.title}</span>
                            <span className="font-label text-label text-foreground-muted break-words">{nameOf(it)}, {flowLabels[it.flow].toLowerCase()}</span>
                          </button>
                          {/* What the card says to someone who does not use a mouse. The page of the iteration shows it too. */}
                          <span id={`queue-${it.id}`} className="sr-only">Stage: {it.state === 'CANCELED' ? 'Canceled' : currentStep(it).name}. {next(it)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        </aside>
      )}
      {visible && looked && <About {...looked} workspace={nameOf(looked.iteration)} />}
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
