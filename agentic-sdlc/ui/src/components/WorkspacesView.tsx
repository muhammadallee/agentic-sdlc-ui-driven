import { useState } from 'react';
import { useConnections } from '../useConnections.ts';
import type { Iteration, Role, Sources, Workspace } from '../types.ts';
import { ChecksPanel } from './ChecksPanel.tsx';
import { GitLabPanel } from './GitLabPanel.tsx';
import { OracleReadinessPanel } from './OracleReadinessPanel.tsx';
import type { SettingsSection } from './SettingsView.tsx';
import { SourcePanel } from './SourcePanel.tsx';
import { StatusPill } from './StatusPill.tsx';
import { flowLabels } from './WorkQueueSidebar.tsx';
import { button, card, note, page } from './ui.ts';

interface Props {
  workspaces: Workspace[];
  iterations: Iteration[];
  selectedId: string | null;
  role: Role;
  canCreate: boolean;
  onSelect: (id: string) => void;
  onNewWorkspace: () => void;
  onNewIteration: (workspaceId: string) => void;
  onOpenIteration: (id: string) => void;
  onOpenSettings: (section: SettingsSection) => void;
  onImport: () => void;
}

const steps = [
  { title: 'Describe what you want', text: 'Name the product and say what to build or change. It gets a workspace of its own. A practice run needs nothing else and costs nothing.' },
  { title: 'Decide at each review', text: 'The requirements, the design and the plan are written for you. You read each of them, and approve it or ask for changes.' },
  { title: 'Connect what it needs', text: 'GitLab and Oracle are asked for before the build, and only if the work needs them. Every workspace shares them, so you can also enter them now.' },
];

function FirstRun({ canCreate, role, onNewWorkspace, onNewIteration, onOpenSettings, onImport }: Pick<Props, 'canCreate' | 'role' | 'onNewWorkspace' | 'onNewIteration' | 'onOpenSettings' | 'onImport'>) {
  return (
    <div className={page}>
      <header className="flex flex-col gap-sm">
        <h1 className="font-display text-display text-foreground">Start your first product</h1>
        <p className="font-body text-body text-foreground-muted">There is nothing here yet. This is how it goes, and you begin with the first step.</p>
      </header>
      <ol className="grid grid-cols-1 md:grid-cols-3 gap-lg">
        {steps.map((s, i) => (
          <li key={s.title} className={`${card} flex flex-col gap-sm items-start`}>
            <span className={`inline-flex items-center justify-center w-7 h-7 rounded-full font-label text-label ${i === 0 ? 'bg-primary text-on-primary' : 'bg-surface-sunken text-foreground border border-border-strong'}`} aria-hidden="true">{i + 1}</span>
            <h2 className="font-h2 text-h2 text-foreground">{s.title}</h2>
            <p className="font-body text-body text-foreground-muted flex-1">{s.text}</p>
            {i === 0 && (
              <div className="flex flex-wrap gap-sm">
                <button type="button" className={button.primary} disabled={!canCreate} onClick={() => onNewIteration('')}>Describe it</button>
                <button type="button" className={button.secondary} disabled={!canCreate} onClick={onNewWorkspace}>New workspace</button>
              </div>
            )}
            {i === 2 && <button type="button" className={button.secondary} onClick={() => onOpenSettings('gitlab')}>Open settings</button>}
          </li>
        ))}
      </ol>
      {role === 'owner' && (
        <section aria-labelledby="import-heading" className={`${card} flex flex-wrap items-center justify-between gap-md`}>
          <div>
            <h2 id="import-heading" className="font-h3 text-h3 text-foreground">Do you already have a package?</h2>
            <p className={note}>It brings its own workspace and iteration, with the state they were in. You do not need the steps above.</p>
          </div>
          <button type="button" className={button.secondary} onClick={onImport}>Import package</button>
        </section>
      )}
    </div>
  );
}

export function WorkspacesView(props: Props) {
  const { workspaces, iterations, selectedId, role, canCreate } = props;
  const { connections, error } = useConnections();
  /** Kept with the workspace it belongs to, so another workspace never sees it. */
  const [known, setKnown] = useState<{ id: string; sources: Sources } | null>(null);
  const workspace = workspaces.find((w) => w.id === selectedId) ?? workspaces.at(-1);
  if (!workspace) return <FirstRun {...props} />;
  const mine = iterations.filter((i) => i.workspace_id === workspace.id).reverse();
  return (
    <div className={page}>
      <header className="flex flex-wrap items-center justify-between gap-md">
        <h1 className="font-display text-display text-foreground">Workspaces</h1>
        <div className="flex flex-wrap gap-sm">
          {role === 'owner' && <button type="button" className={button.secondary} onClick={props.onImport}>Import package</button>}
          <button type="button" className={button.secondary} disabled={!canCreate} onClick={props.onNewWorkspace}>New workspace</button>
        </div>
      </header>
      <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] min-[1700px]:grid-cols-[320px_minmax(0,1fr)] gap-xl items-start">
        <nav aria-label="Workspaces" className="bg-surface border border-border rounded-lg overflow-hidden">
          <ul className="divide-y divide-border max-h-[280px] lg:max-h-[70vh] overflow-y-auto">
            {[...workspaces].reverse().map((w) => {
              const count = iterations.filter((i) => i.workspace_id === w.id).length;
              const on = w.id === workspace.id;
              return (
                <li key={w.id}>
                  <button type="button" aria-current={on || undefined} onClick={() => props.onSelect(w.id)}
                    className={`w-full text-left px-lg py-md cursor-pointer -outline-offset-2 ${on ? 'bg-primary-muted' : 'hover:bg-surface-sunken'}`}>
                    <span className="block font-h3 text-h3 text-foreground break-words">{w.name}</span>
                    <span className="block font-label text-label text-foreground-muted">{count} {count === 1 ? 'iteration' : 'iterations'}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="flex flex-col gap-lg min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-md">
            <h2 className="font-h1 text-h1 text-foreground break-words">{workspace.name}</h2>
            <button type="button" className={button.primary} disabled={!canCreate} onClick={() => props.onNewIteration(workspace.id)}>Start a new iteration</button>
          </div>
          {error && <p role="alert" className="font-body text-body-sm text-on-danger-muted">The shared settings could not be loaded: {error}</p>}
          <section aria-labelledby="iterations-heading" className={`${card} flex flex-col gap-md`}>
            <h3 id="iterations-heading" className="font-h3 text-h3 text-foreground">Iterations</h3>
            {mine.length === 0 ? <p className={note}>None yet. Start one to see how the work moves through the reviews. A simulated run costs nothing.</p> : (
              <ul className="divide-y divide-border border-y border-border">
                {mine.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-sm py-sm">
                    <span className="flex items-baseline gap-md min-w-0 font-body text-body text-foreground">
                      <span className="font-mono text-mono text-foreground-muted">{i.id}</span>
                      <span className="break-words min-w-0">{i.title} <span className="text-foreground-muted">{flowLabels[i.flow].toLowerCase()}</span></span>
                    </span>
                    <span className="flex items-center gap-sm"><StatusPill state={i.state} /><button type="button" className={button.secondary} aria-label={`Open ${i.id}`} onClick={() => props.onOpenIteration(i.id)}>Open</button></span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="source-heading" className={`${card} flex flex-col gap-md`}>
            <div>
              <h3 id="source-heading" className="font-h3 text-h3 text-foreground">Existing source</h3>
              <p className={note}>Only for a product that already has code. A brownfield iteration reads it first and then changes it.</p>
            </div>
            <SourcePanel key={workspace.id} folded workspaceId={workspace.id} role={role} onSources={(sources) => setKnown({ id: workspace.id, sources })} />
          </section>
          <ChecksPanel key={`checks-${workspace.id}`} workspaceId={workspace.id} role={role} />
          {connections && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-lg items-start">
              <GitLabPanel key={`gitlab-${workspace.id}`} workspace={workspace} role={role} shared={connections.gitlab} iterations={mine} sources={known?.id === workspace.id ? known.sources : {}} onOpenSettings={() => props.onOpenSettings('gitlab')} />
              <OracleReadinessPanel key={`oracle-${workspace.id}`} workspaceId={workspace.id} name={workspace.name} role={role} shared={connections.oracle} onOpenSettings={() => props.onOpenSettings('oracle')} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
