import type { Actor } from '../types.ts';

export type View = 'home' | 'live-flow' | 'details' | 'work' | 'releases' | 'settings';
const items: { id: View; label: string; icon: string }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'live-flow', label: 'Live Flow', icon: 'account_tree' },
  { id: 'details', label: 'Details', icon: 'dashboard' },
  { id: 'work', label: 'Agents & recovery', icon: 'smart_toy' },
  { id: 'releases', label: 'Releases', icon: 'sell' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

export function TopBar({ actor, view, onView, connected, simulated }: { actor: Actor; view: View; onView: (v: View) => void; connected: boolean; simulated: boolean }) {
  return (
    <header className="sticky top-0 z-30 min-h-14 bg-surface border-b border-border px-lg flex flex-wrap items-center justify-between gap-lg">
      <div className="flex flex-wrap items-center gap-md min-w-0">
        <div className="flex items-center gap-sm shrink-0">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-primary-muted text-on-primary-muted border border-border">
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">deployed_code</span>
          </span>
          <span className="font-h3 text-h3 text-foreground leading-none whitespace-nowrap">Agentic SDLC</span>
        </div>
        <nav aria-label="Primary navigation" className="flex items-center gap-xs md:ml-xl md:pl-xl overflow-x-auto">
          {items.map((item) => (
            <button key={item.id} type="button" aria-current={view === item.id ? 'page' : undefined} onClick={() => onView(item.id)}
              className={`inline-flex items-center gap-xs px-md py-sm rounded-md font-label text-label transition-colors duration-state-change whitespace-nowrap shrink-0 cursor-pointer border ${view === item.id ? 'bg-surface-sunken text-foreground border-border-strong' : 'bg-transparent text-foreground-muted hover:text-foreground hover:bg-surface-sunken border-transparent'}`}>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">{item.icon}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
      </div>
      <div className="flex items-center gap-sm shrink-0">
        {simulated && <span className="bg-warning-muted text-on-warning-muted font-label text-label px-sm py-xs rounded-full" title="Phases of this iteration are simulated. No model is called and no code is written.">Simulated</span>}
        <span role="status" className="font-label text-label text-foreground-muted">{connected ? 'Live' : 'Disconnected, retrying'}</span>
        <span className="inline-flex items-center justify-center h-7 px-sm rounded-full bg-surface-sunken border border-border-strong font-label text-label text-foreground font-semibold" title={actor.role}>{actor.id}</span>
      </div>
    </header>
  );
}
