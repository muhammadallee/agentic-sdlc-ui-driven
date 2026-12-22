import { useConnections } from '../useConnections.ts';
import type { Iteration, Role, Workspace } from '../types.ts';
import { GitLabPanel } from './GitLabPanel.tsx';
import { OracleReadinessPanel } from './OracleReadinessPanel.tsx';
import type { SettingsSection } from './SettingsView.tsx';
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
  onImport: (file: File) => void;
}

function ImportHandoff({ onImport }: { onImport: (file: File) => void }) {
  return (
    <section className={`${card} flex flex-col gap-sm`}>
      <h2 className="font-h3 text-h3 text-foreground">Continue work from another computer</h2>
      <p className={note}>The file records which gates were approved, and importing it accepts those approvals. Only import a file you exported yourself or got from someone you trust.</p>
      <label className="flex flex-col gap-xs font-label text-label text-foreground">
        Import a handoff file
        <input type="file" accept="application/json,.json" className="font-body text-body-sm max-w-full file:mr-md file:cursor-pointer file:rounded-md file:border file:border-solid file:border-border-strong file:bg-surface file:px-md file:py-sm file:font-label file:text-label" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onImport(file);
        }} />
      </label>
    </section>
  );
}

const steps: { title: string; text: string; section?: SettingsSection; action?: string }[] = [
  { title: 'Connect GitLab and Oracle', text: 'Every workspace shares them, so you enter them once. A simulated run needs neither, so you can do this later.', section: 'gitlab', action: 'Open settings' },
  { title: 'Create a workspace', text: 'One for each product. It holds the iterations, the GitLab projects and the database schema.' },
  { title: 'Start an iteration', text: 'Describe a feature or a defect. The agents write, and you decide at each gate.' },
];

function FirstRun({ canCreate, role, onNewWorkspace, onOpenSettings, onImport }: Pick<Props, 'canCreate' | 'role' | 'onNewWorkspace' | 'onOpenSettings' | 'onImport'>) {
  return (
    <div className={page}>
      <header className="flex flex-col gap-sm">
        <h1 className="font-display text-display text-foreground">Set up your first product</h1>
        <p className="font-body text-body text-foreground-muted">No product workspaces yet. These are the three steps from here to a running iteration.</p>
      </header>
      <ol className="grid grid-cols-1 md:grid-cols-3 gap-lg">
        {steps.map((s, i) => (
          <li key={s.title} className={`${card} flex flex-col gap-sm items-start`}>
            <span className={`inline-flex items-center justify-center w-7 h-7 rounded-full font-label text-label ${i === 1 ? 'bg-primary text-on-primary' : 'bg-surface-sunken text-foreground border border-border-strong'}`} aria-hidden="true">{i + 1}</span>
            <h2 className="font-h2 text-h2 text-foreground">{s.title}</h2>
            <p className="font-body text-body text-foreground-muted flex-1">{s.text}</p>
            {s.section && <button type="button" className={button.secondary} onClick={() => onOpenSettings(s.section ?? 'gitlab')}>{s.action}</button>}
            {i === 1 && <button type="button" className={button.primary} disabled={!canCreate} onClick={onNewWorkspace}>New workspace</button>}
          </li>
        ))}
      </ol>
      {role === 'owner' && <ImportHandoff onImport={onImport} />}
    </div>
  );
}

export function WorkspacesView(props: Props) {
  const { workspaces, iterations, selectedId, role, canCreate } = props;
  const { connections, error } = useConnections();
  const workspace = workspaces.find((w) => w.id === selectedId) ?? workspaces.at(-1);
  if (!workspace) return <FirstRun {...props} />;
  const mine = iterations.filter((i) => i.workspace_id === workspace.id).reverse();
  return (
    <div className={page}>
      <header className="flex flex-wrap items-center justify-between gap-md">
        <h1 className="font-display text-display text-foreground">Workspaces</h1>
        <button type="button" className={button.secondary} disabled={!canCreate} onClick={props.onNewWorkspace}>New workspace</button>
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
                    className={`w-full text-left px-lg py-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${on ? 'bg-primary-muted' : 'hover:bg-surface-sunken'}`}>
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
            {mine.length === 0 ? <p className={note}>None yet. Start one to see how the work moves through the gates. A simulated run costs nothing.</p> : (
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
          {connections && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-lg items-start">
              <GitLabPanel key={`gitlab-${workspace.id}`} workspace={workspace} role={role} shared={connections.gitlab} onOpenSettings={() => props.onOpenSettings('gitlab')} />
              <OracleReadinessPanel key={`oracle-${workspace.id}`} workspaceId={workspace.id} role={role} shared={connections.oracle} onOpenSettings={() => props.onOpenSettings('oracle')} />
            </div>
          )}
          {role === 'owner' && <ImportHandoff onImport={props.onImport} />}
        </div>
      </div>
    </div>
  );
}
