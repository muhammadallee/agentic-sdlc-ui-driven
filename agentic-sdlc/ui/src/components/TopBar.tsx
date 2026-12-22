import type { Actor } from '../types.ts';

export type IterationTab = 'live-flow' | 'details' | 'documents' | 'code';
export type View = IterationTab | 'workspaces' | 'releases' | 'settings';
const work: { id: View; label: string; icon: string }[] = [
  { id: 'live-flow', label: 'Live Flow', icon: 'account_tree' },
  { id: 'details', label: 'Details', icon: 'dashboard' },
  { id: 'documents', label: 'Documents', icon: 'description' },
  { id: 'code', label: 'Code', icon: 'code' },
];
const manage: { id: View; label: string; icon: string }[] = [
  { id: 'workspaces', label: 'Workspaces', icon: 'deployed_code' },
  { id: 'releases', label: 'Releases', icon: 'rocket_launch' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];
export const isIterationTab = (view: View): view is IterationTab => work.some((w) => w.id === view);

export function TopBar({ actor, view, onView, connected, simulated, hasIterations }: { actor: Actor; view: View; onView: (v: View) => void; connected: boolean; simulated: boolean; hasIterations: boolean }) {
  const item = ({ id, label, icon }: (typeof work)[number]) => (
    <button key={id} type="button" aria-current={view === id ? 'page' : undefined} onClick={() => onView(id)}
      className={`inline-flex items-center gap-xs px-md py-sm rounded-md font-label text-label transition-colors duration-state-change whitespace-nowrap shrink-0 cursor-pointer border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${view === id ? 'bg-surface-sunken text-foreground border-border-strong' : 'bg-transparent text-foreground-muted hover:text-foreground hover:bg-surface-sunken border-transparent'}`}>
      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">{icon}</span>
      <span>{label}</span>
    </button>
  );
  return (
    <header className="sticky top-0 z-30 min-h-14 bg-surface border-b border-border px-lg flex flex-wrap items-center gap-x-xl gap-y-xs py-sm lg:py-0">
      <div className="flex items-center gap-sm shrink-0">
        <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-primary-muted text-on-primary-muted border border-border">
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">deployed_code</span>
        </span>
        <span className="font-h3 text-h3 text-foreground leading-none whitespace-nowrap">Agentic SDLC</span>
      </div>
      <nav aria-label="Primary navigation" className="order-last lg:order-none w-full lg:w-auto lg:flex-1 flex items-center gap-xs overflow-x-auto py-1 min-w-0">
        {hasIterations && work.map(item)}
        <span className="flex items-center gap-xs lg:ml-auto">{manage.map(item)}</span>
      </nav>
      <div className="flex items-center gap-sm shrink-0 ml-auto lg:ml-0">
        {simulated && <span className="bg-warning-muted text-on-warning-muted font-label text-label px-sm py-xs rounded-full" title="Phases of this iteration are simulated. No model is called and no code is written.">Simulated</span>}
        <span role="status" className="inline-flex items-center gap-xs font-label text-label text-foreground-muted">
          <span className={`w-2 h-2 rounded-full ${connected ? 'bg-success' : 'bg-danger'}`} aria-hidden="true" />{connected ? 'Connected' : 'Disconnected, retrying'}
        </span>
        <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-surface-sunken border border-border-strong font-label text-label text-foreground font-semibold" title={`${actor.id}, ${actor.role}`}>
          <span aria-hidden="true">{actor.id.slice(0, 2).toUpperCase()}</span><span className="sr-only">Signed in as {actor.id}, {actor.role}</span>
        </span>
      </div>
    </header>
  );
}
