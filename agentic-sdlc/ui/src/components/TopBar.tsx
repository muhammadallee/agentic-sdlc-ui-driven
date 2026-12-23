import type { Actor } from '../types.ts';
import { Menu } from './Menu.tsx';

/** Overview, artifacts and code are the pages inside Details. */
export type IterationTab = 'live-flow' | 'details' | 'artifacts' | 'code';
export type View = IterationTab | 'workspaces' | 'services' | 'releases' | 'settings';
const work: { id: View; label: string; icon: string }[] = [
  { id: 'live-flow', label: 'Visual Flow', icon: 'account_tree' },
  { id: 'details', label: 'Details', icon: 'dashboard' },
];
/** What covers everything and is needed now and then, so it is behind one button. */
const manage: { id: View; label: string; icon: string }[] = [
  { id: 'workspaces', label: 'Workspaces', icon: 'deployed_code' },
  { id: 'services', label: 'Services', icon: 'hub' },
  { id: 'releases', label: 'Releases', icon: 'rocket_launch' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];
export const isIterationTab = (view: View): view is IterationTab => ['live-flow', 'details', 'artifacts', 'code'].includes(view);

export function TopBar({ actor, view, onView, hasIterations }: { actor: Actor; view: View; onView: (v: View) => void; hasIterations: boolean }) {
  const shown = view === 'artifacts' || view === 'code' ? 'details' : view;
  const tab = (current: boolean) => `inline-flex items-center gap-xs px-md py-sm rounded-md font-label text-label transition-colors duration-state-change whitespace-nowrap shrink-0 cursor-pointer border ${current ? 'bg-surface-sunken text-foreground border-border-strong' : 'bg-transparent text-foreground-muted hover:text-foreground hover:bg-surface-sunken border-transparent'}`;
  return (
    <header className="sticky top-0 z-30 min-h-14 bg-surface border-b border-border px-lg flex flex-wrap items-center gap-x-xl gap-y-xs py-sm md:py-0">
      {/* While the work queue is open the name is as wide as the queue, so the tabs start where the content does. */}
      <div className="flex items-center gap-sm shrink-0 md:group-has-[[data-work-queue]]/app:w-[224px] 2xl:group-has-[[data-work-queue]]/app:w-[calc(200px+var(--spacing-2xl))] min-[1700px]:group-has-[[data-work-queue]]/app:w-[calc(240px+var(--spacing-2xl))]">
        <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-primary-muted text-on-primary-muted border border-border">
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">deployed_code</span>
        </span>
        <span className="font-h3 text-h3 text-foreground leading-none whitespace-nowrap">Agentic SDLC</span>
      </div>
      {hasIterations && (
        <nav aria-label="Primary navigation" className="order-last md:order-none w-full md:w-auto flex items-center gap-xs overflow-x-auto py-1 min-w-0">
          {work.map(({ id, label, icon }) => (
            <button key={id} type="button" aria-current={shown === id ? 'page' : undefined} onClick={() => onView(id)} className={tab(shown === id)}>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">{icon}</span>
              <span>{label}</span>
            </button>
          ))}
        </nav>
      )}
      <div className="flex items-center gap-md shrink-0 ml-auto">
        <Menu label="Manage" alignRight 
          className={tab(manage.some((m) => m.id === view))}
          items={manage.map(({ id, label, icon }) => ({ label, icon, current: view === id, onSelect: () => onView(id) }))} />
        <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-surface-sunken border border-border-strong font-label text-label text-foreground font-semibold" title={`${actor.id}, ${actor.role}`}>
          <span aria-hidden="true">{actor.id.slice(0, 2).toUpperCase()}</span><span className="sr-only">Signed in as {actor.id}, {actor.role}</span>
        </span>
      </div>
    </header>
  );
}
