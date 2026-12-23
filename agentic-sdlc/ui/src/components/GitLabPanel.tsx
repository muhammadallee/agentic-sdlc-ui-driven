import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { Iteration, ProvisionInput, ProvisionPlan, Repositories, Role, SharedGitLab, Sources, Workspace } from '../types.ts';
import { FormError } from './FormError.tsx';
import { ParentGroup } from './ParentGroup.tsx';
import { button, card, field, note, sunken } from './ui.ts';

const actionLabel = { create: 'Create', finish: 'Finish setting up', reuse: 'Already in place' };
const roleLabel: Record<string, string> = { orchestration: 'Artifacts', frontend: 'Frontend', backend: 'Backend' };
type ProjectRole = ProvisionInput['projects'][number]['role'];
export const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
const defaults = (group: string): Record<ProjectRole, string> => ({ orchestration: 'agentic-sdlc', frontend: `${group}-web`, backend: `${group}-api` });

/** What was asked for when the projects were made, read back from their paths. Null while the paths are not known. */
function existing(r: Repositories): ProvisionInput | null {
  if (!r.base_url || !r.group_path || r.projects.some((p) => !p.path)) return null;
  const parts = r.group_path.split('/');
  const group = parts.pop() ?? '';
  if (parts.length === 0) return null;
  return {
    base_url: r.base_url, parent_group: parts.join('/'), group, create_group_if_missing: false,
    // Existing source can live anywhere, so it keeps its own address.
    projects: r.projects.map((p) => ({ role: p.role as ProjectRole, path: p.path?.split('/').at(-1) ?? '', ...(p.path?.startsWith(`${r.group_path}/`) ? {} : { bind_path: p.path ?? '' }) })),
  };
}

/** The project path of an address on the shared server, or null when it is somewhere else. */
export function pathOn(baseUrl: string, remote: string | undefined): string | null {
  if (!remote) return null;
  try {
    const base = new URL(baseUrl);
    const ssh = /^[\w.-]+@([^:/]+):(.+)$/.exec(remote);
    const url = ssh ? null : new URL(remote);
    if ((ssh?.[1] ?? url?.hostname) !== base.hostname) return null;
    const root = base.pathname.replace(/\/+$/, '');
    const full = ssh?.[2] ?? url?.pathname ?? '';
    const path = (!ssh && root && full.startsWith(`${root}/`) ? full.slice(root.length) : full).replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
    return path.includes('/') ? path : null;
  } catch {
    return null;
  }
}
/** The parts a workspace builds, from what its iterations need. Both until one of them says. */
function partsOf(iterations: Iteration[]): { backend: boolean; frontend: boolean } {
  const scopes = iterations.filter((i) => i.state !== 'CANCELED').flatMap((i) => (i.scope ? [i.scope.builds] : []));
  const needs = (role: 'backend' | 'frontend') => scopes.length === 0 || scopes.some((b) => b === 'both' || b === role);
  return { backend: needs('backend'), frontend: needs('frontend') };
}

/** The GitLab projects of one workspace. The server is shared and lives in Settings. */
export function GitLabPanel({ workspace, role, shared, iterations = [], sources = {}, onOpenSettings }: { workspace: Workspace; role: Role; shared: SharedGitLab | null; iterations?: Iteration[]; sources?: Sources; onOpenSettings: () => void }) {
  const [repositories, setRepositories] = useState<Repositories | null>(null);
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState(slugOf(workspace.name));
  const [create, setCreate] = useState(true);
  const [parent, setParent] = useState(shared?.parent_group ?? '');
  /** Only what a person ticked or unticked. The rest follows what the iterations build. */
  const [chosen, setChosen] = useState<{ backend?: boolean; frontend?: boolean }>({});
  /** Only names a person changed. The others follow the group. */
  const [names, setNames] = useState<Partial<Record<ProjectRole, string>>>({});
  /** The plan on screen, together with the exact input that produced it. */
  const [preview, setPreview] = useState<{ input: ProvisionInput; plan: ProvisionPlan } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api.repositories(workspace.id).then(
      (r) => { if (current) setRepositories(r); },
      (e: Error) => { if (current) setError(e.message); },
    );
    return () => { current = false; };
  }, [workspace.id]);

  // A confirmation must be for what is on screen, so any edit withdraws the preview.
  const edited = () => { setPreview(null); setError(null); };
  const run = (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    fn().catch((e: Error) => { setPreview(null); setError(e.message); }).finally(() => setBusy(false));
  };
  const review = (input: ProvisionInput) => run(async () => setPreview({ input, plan: await api.gitlabPreview(workspace.id, input) }));
  const paths = { ...defaults(group.trim()), ...names };
  const bound = (r: ProjectRole) => repositories?.projects.some((p) => p.role === r) ?? false;
  const parts = { ...partsOf(iterations), ...chosen };
  const needed = (r: ProjectRole) => r === 'orchestration' || bound(r) || Boolean(sources[r]) || parts[r];
  const existingPath = (r: ProjectRole) => (r === 'orchestration' || bound(r) || !shared ? null : pathOn(shared.base_url, sources[r]?.remote));
  const elsewhere = (['backend', 'frontend'] as const).filter((r) => shared && sources[r] && !bound(r) && !existingPath(r));
  const can = role === 'owner' || role === 'operator';
  const count = repositories?.projects.length ?? 0;
  const complete = repositories?.complete ?? false;
  const again = repositories && complete ? existing(repositories) : null;
  const allInPlace = preview?.plan.items.every((i) => i.action === 'reuse') ?? false;

  return (
    <section aria-label={`GitLab projects for ${workspace.name}`} className={`${card} flex flex-col gap-md`}>
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <h3 className="font-h3 text-h3 text-foreground">GitLab projects</h3>
        {complete
          ? <span className="font-label text-label bg-success-muted text-on-success-muted rounded-full px-md py-xs">{count} {count === 1 ? 'project' : 'projects'} bound</span>
          : <span className="font-label text-label text-foreground-muted">{count > 0 ? 'Setup not finished' : 'No projects bound'}</span>}
      </div>
      {count > 0 && repositories && (
        <ul className="divide-y divide-border border-y border-border">
          {repositories.projects.map((p) => (
            <li key={p.role} className="flex flex-wrap items-baseline justify-between gap-x-md py-sm font-body text-body-sm text-foreground">
              <span>{roleLabel[p.role] ?? p.role}</span>
              {p.web_url && p.path
                ? <a className="font-mono text-mono text-primary underline break-all" href={p.web_url} target="_blank" rel="noopener noreferrer">{p.path}</a>
                : <span className="font-mono text-mono text-foreground-muted">project {p.project_id}</span>}
            </li>
          ))}
        </ul>
      )}
      <FormError>{error}</FormError>
      {!shared && !complete && repositories && (
        <div className="flex flex-col items-start gap-sm">
          <p className={note}>The GitLab address is the same for every workspace. Add it once in Settings, then create the projects here.</p>
          <button type="button" className={button.secondary} onClick={onOpenSettings}>Open GitLab settings</button>
        </div>
      )}
      {shared && !open && repositories && !complete && (
        <div className="flex flex-col items-start gap-sm">
          <p className={note}>The artifacts get a project, and so does each part you build. You choose the parent group and see the list before anything is created.</p>
          <button type="button" className={button.secondary} disabled={!can} onClick={() => setOpen(true)}>{count > 0 ? 'Finish setting up GitLab' : 'Set up GitLab'}</button>
        </div>
      )}
      {again && !preview && (
        <div className="flex flex-wrap gap-sm">
          <button type="button" className={button.secondary} disabled={!can || busy} onClick={() => review(again)}>{busy ? 'Checking GitLab…' : 'Check the setup'}</button>
          {(['backend', 'frontend'] as const).filter((r) => !bound(r)).map((r) => (
            <button key={r} type="button" className={button.secondary} disabled={!can || busy} onClick={() => {
              const existing = existingPath(r);
              review({ ...again, projects: [...again.projects, { role: r, path: existing?.split('/').at(-1) ?? defaults(again.group)[r], ...(existing ? { bind_path: existing } : {}) }] });
            }}>Add a {r} project</button>
          ))}
        </div>
      )}
      {shared && open && !complete && (
        <form className="flex flex-col gap-md" onSubmit={(e) => {
          e.preventDefault();
          review({
            base_url: shared.base_url, parent_group: parent.trim(), group: group.trim(), create_group_if_missing: create,
            projects: (['orchestration', 'frontend', 'backend'] as const).filter(needed).map((r) => {
              const existing = existingPath(r);
              return existing ? { role: r, path: existing.split('/').at(-1) ?? '', bind_path: existing } : { role: r, path: paths[r].trim() };
            }),
          });
        }}>
          <ParentGroup id="workspace-parent-group" baseUrl={shared.base_url} value={parent} disabled={busy} onChange={(v) => { setParent(v); edited(); }} hint="Where the group of this product goes." />
          <label className="flex flex-col gap-xs font-label text-label text-foreground">Product group
            <input className={field} required value={group} disabled={busy} onChange={(e) => { setGroup(e.target.value); edited(); }} />
            <span className={note}>Created inside <span className="font-mono">{parent || 'the parent group'}</span> on {shared.base_url.replace(/^https?:\/\//, '')}.</span>
          </label>
          <label className="flex items-center gap-sm font-label text-label text-foreground">
            <input type="checkbox" checked={create} disabled={busy} onChange={(e) => { setCreate(e.target.checked); edited(); }} />
            Create this group if it does not exist
          </label>
          <fieldset className="grid grid-cols-1 sm:grid-cols-3 gap-md">
            <legend className="font-label text-label text-foreground mb-xs">Project names</legend>
            {(['orchestration', 'frontend', 'backend'] as const).filter(needed).map((r) => {
              const existing = existingPath(r);
              return existing
                ? <p key={r} className="flex flex-col gap-xs font-label text-label text-foreground-muted">{roleLabel[r]}<span className="font-mono text-mono text-foreground break-all py-md">{existing}</span><span className={note}>Existing project. It is used as it is.</span></p>
                : (
                  <label key={r} className="flex flex-col gap-xs font-label text-label text-foreground-muted">{roleLabel[r]}
                    <input className={field} required value={paths[r]} disabled={busy} onChange={(e) => { setNames({ ...names, [r]: e.target.value }); edited(); }} />
                  </label>
                );
            })}
          </fieldset>
          <fieldset className="flex flex-wrap gap-lg">
            <legend className="font-label text-label text-foreground mb-xs">Parts of this product</legend>
            {(['backend', 'frontend'] as const).map((r) => (
              <label key={r} className="flex items-center gap-sm font-label text-label text-foreground">
                <input type="checkbox" checked={needed(r)} disabled={busy || bound(r) || Boolean(sources[r])} onChange={(e) => { setChosen({ ...chosen, [r]: e.target.checked }); edited(); }} />Build a {r}
              </label>
            ))}
            <p className={`${note} w-full`}>No project is created for a part you leave out. You can add it later.</p>
          </fieldset>
          {elsewhere.map((r) => <p key={r} className="bg-warning-muted text-on-warning-muted rounded-md p-md font-body text-body-sm">The existing {r} source is not on {shared.base_url.replace(/^https?:\/\//, '')}, so a new project would be created for it. Use a clone from that server to keep working in the existing project.</p>)}
          <div className="flex flex-wrap gap-sm">
            <button type="submit" className={preview ? button.secondary : button.primary} disabled={busy}>{busy && !preview ? 'Checking GitLab…' : 'Preview'}</button>
            <button type="button" className={button.secondary} disabled={busy} onClick={() => { setOpen(false); edited(); }}>Cancel</button>
          </div>
        </form>
      )}
      {preview && (
        <div className="flex flex-col gap-md">
          {preview.plan.blockers.map((b) => <p key={b} className="bg-danger-muted text-on-danger-muted rounded-md p-md font-body text-body-sm">{b}</p>)}
          {preview.plan.proposals.map((p) => <p key={p} className="bg-warning-muted text-on-warning-muted rounded-md p-md font-body text-body-sm">{p}</p>)}
          <ul className="flex flex-col gap-sm">
            {preview.plan.items.map((item) => (
              <li key={item.path} className={`${sunken} flex flex-col gap-xs`}>
                <span className="font-label text-label text-foreground">{actionLabel[item.action]}: <span className="font-mono break-all">{item.path}</span></span>
                {item.steps.length > 0 && <ul className="list-disc pl-lg font-body text-body-sm text-foreground-muted">{item.steps.map((s) => <li key={s}>{s}</li>)}</ul>}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-sm">
            {complete && allInPlace && preview.plan.blockers.length === 0
              ? <p className={note}>Everything is as it should be.</p>
              : <button type="button" className={button.primary} disabled={busy || !can || preview.plan.blockers.length > 0}
                onClick={() => run(async () => { setRepositories(await api.gitlabApply(workspace.id, { ...preview.input, confirm: preview.plan.hash })); setPreview(null); setOpen(false); })}>
                {complete ? 'Confirm and finish' : 'Confirm and create'}
              </button>}
            {complete && <button type="button" className={button.secondary} disabled={busy} onClick={() => setPreview(null)}>Close</button>}
          </div>
        </div>
      )}
    </section>
  );
}
