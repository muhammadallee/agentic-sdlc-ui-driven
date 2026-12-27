import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { ChecksView, Iteration, IterationWork, Role, SetupRow, Sources } from '../types.ts';
import { useConnections } from '../useConnections.ts';
import { ChecksForm } from './ChecksForm.tsx';
import { ChangedTables } from './ExistingTables.tsx';
import { FormError } from './FormError.tsx';
import { GitLabPanel } from './GitLabPanel.tsx';
import { Modal } from './Modal.tsx';
import { OracleReadinessPanel } from './OracleReadinessPanel.tsx';
import { button, card, note, sunken } from './ui.ts';

const groups = [['projects', 'Projects'], ['database', 'Database'], ['checks', 'Checks']] as const;
const actions = { gitlab: 'Set up GitLab', checks: 'Set the checks', database: 'Connect the database', tables: 'Review the changes', look: 'Check again' };

/** What the build still needs. Settling the last row starts nothing: that is a click of its own. */
export function PreparePanel({ iteration, workspaceName, iterations, work, role, act, onOpenSettings }: {
  iteration: Iteration; workspaceName: string; iterations: Iteration[]; work: IterationWork | null; role: Role; act: (fn: () => Promise<unknown>) => void; onOpenSettings: (section: 'gitlab' | 'oracle') => void;
}) {
  const [rows, setRows] = useState<SetupRow[] | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<SetupRow | null>(null);
  const [checks, setChecks] = useState<ChecksView[] | null>(null);
  const [sources, setSources] = useState<Sources>({});
  const { connections } = useConnections();
  const { id, workspace_id: workspaceId } = iteration;
  const look = useCallback(() => {
    setBusy(true);
    setError(null);
    return api.setup(id).then(setRows, (e: Error) => setError(e.message)).finally(() => setBusy(false));
  }, [id]);
  // A new revision means that the service has just looked too, and may have found something else.
  useEffect(() => { void look(); }, [look, iteration.revision]);

  const may = role === 'owner' || role === 'operator';
  const close = () => { setOpen(null); void look(); };
  const settle = (row: SetupRow) => {
    if (row.fix === 'look') return void look();
    if (row.fix === 'checks') return void api.checks(workspaceId).then((v) => { setChecks(v); setOpen(row); }, (e: Error) => setError(e.message));
    if (row.fix === 'gitlab') return void api.sources(workspaceId).then((s) => { setSources(s); setOpen(row); }, (e: Error) => setError(e.message));
    setOpen(row);
  };
  const missing = rows?.filter((r) => !r.ok) ?? [];
  const passed = rows?.filter((r) => r.ok) ?? [];
  const view = checks?.find((c) => c.role === open?.role);
  const parts = [...new Set((work?.packages ?? []).map((p) => p.repository))].sort();
  const left = work ? Math.max(0, work.budget.limit_usd - work.budget.spent_usd) : null;
  const model = iteration.settings?.agent_model;
  const facts = [
    parts.length > 0 ? `It builds the ${parts.join(' and the ')}.` : '',
    model ? `The agents use ${model}.` : '',
    left === null ? '' : `$${left.toFixed(2)} of $${work?.budget.limit_usd.toFixed(2)} is left.`,
  ].filter(Boolean).join(' ');
  const goTo = (section: 'gitlab' | 'oracle') => { setOpen(null); onOpenSettings(section); };

  return (
    <section aria-labelledby="prepare-heading" className={`${card} flex flex-col gap-md`}>
      <div>
        <h2 id="prepare-heading" className="font-h2 text-h2 text-foreground">Prepare the build</h2>
        <p className={note}>The plan is approved. Nothing is spent on the build until everything here is in place and you start it.</p>
      </div>
      <FormError>{error && `It could not be checked: ${error}`}</FormError>
      {!rows && !error && <p role="status" className={note}>Checking what is in place…</p>}
      {groups.map(([group, title]) => {
        const mine = missing.filter((r) => r.group === group);
        return mine.length === 0 ? null : (
          <div key={group} className="flex flex-col gap-sm">
            <h3 className="font-h3 text-h3 text-foreground">{title}</h3>
            <ul className="flex flex-col gap-sm">
              {mine.map((r) => (
                <li key={r.id} className={`${sunken} flex flex-wrap items-center justify-between gap-sm`}>
                  <span className="min-w-0 flex-1 basis-64">
                    <span className="block font-label text-label text-foreground">{r.label}</span>
                    <span className="block font-body text-body-sm text-foreground-muted break-words">{r.detail}</span>
                  </span>
                  <button type="button" className={button.secondary} aria-label={`${actions[r.fix]}: ${r.label}`} disabled={busy || (!may && r.fix !== 'look')} onClick={() => settle(r)}>{actions[r.fix]}</button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {passed.length > 0 && (
        <details className={sunken}>
          <summary className="font-label text-label text-foreground cursor-pointer">{passed.length} {passed.length === 1 ? 'check' : 'checks'} passed</summary>
          <ul className="list-disc pl-lg mt-sm font-body text-body-sm text-foreground-muted">{passed.map((r) => <li key={r.id}>{r.label}</li>)}</ul>
        </details>
      )}
      {rows && (
        <div className="flex flex-wrap items-center justify-between gap-md pt-md border-t border-border">
          <p className={note}>
            {missing.length > 0 ? `${missing.length} ${missing.length === 1 ? 'thing is' : 'things are'} still missing.` : `Everything is in place. ${facts}`}
          </p>
          <button type="button" className={button.accent} disabled={!may || busy || missing.length > 0} onClick={() => act(() => api.startBuild(iteration.id, iteration.revision))}>Start build</button>
        </div>
      )}
      {open && open.fix !== 'look' && (
        <Modal size="medium" eyebrow={iteration.id} title={open.fix === 'checks' ? `Checks of the ${open.role ?? ''}` : open.fix === 'gitlab' ? 'GitLab projects' : open.fix === 'tables' ? 'Changes to existing tables' : 'Oracle database'} onClose={close}
          footer={open.fix === 'checks' ? null : <button type="button" className={open.fix === 'tables' ? button.secondary : button.primary} onClick={close}>{open.fix === 'tables' ? 'Close' : 'Done'}</button>} dirty>
          {open.fix === 'checks' && view && <ChecksForm workspaceId={workspaceId} view={view} role={role} onSaved={close} onClose={close} />}
          {open.fix === 'gitlab' && connections && <GitLabPanel workspace={{ id: workspaceId, name: workspaceName, created_at: '' }} role={role} shared={connections.gitlab} iterations={iterations.filter((i) => i.workspace_id === workspaceId)} sources={sources} onOpenSettings={() => goTo('gitlab')} />}
          {open.fix === 'tables' && <ChangedTables iteration={iteration} role={role} act={act} onDone={close} />}
          {open.fix === 'database' && connections && <OracleReadinessPanel workspaceId={workspaceId} name={workspaceName} role={role} shared={connections.oracle} onOpenSettings={() => goTo('oracle')} />}
        </Modal>
      )}
    </section>
  );
}
