import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { ProvisionInput, ProvisionPlan, Repositories, Role, Workspace } from '../types.ts';
import { button, card, field, sunken } from './ui.ts';

const actionLabel = { create: 'Create', finish: 'Finish setting up', reuse: 'Already in place' };

export function GitLabPanel({ workspace, role }: { workspace: Workspace; role: Role }) {
  const [repositories, setRepositories] = useState<Repositories | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ baseUrl: '', parent: '', group: '', create: true });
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

  const edit = (change: Partial<typeof form>) => {
    setForm({ ...form, ...change });
    // A confirmation must be for what is on screen, so any edit withdraws the preview.
    setPreview(null);
    setError(null);
  };
  const run = (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    fn().catch((e: Error) => { setPreview(null); setError(e.message); }).finally(() => setBusy(false));
  };
  const input = (): ProvisionInput => {
    const group = form.group.trim();
    return {
      base_url: form.baseUrl.trim(), parent_group: form.parent.trim(), group, create_group_if_missing: form.create,
      projects: [{ role: 'orchestration', path: 'agentic-sdlc' }, { role: 'frontend', path: `${group}-web` }, { role: 'backend', path: `${group}-api` }],
    };
  };
  const can = role === 'owner' || role === 'operator';
  const count = repositories?.projects.length ?? 0;
  const complete = repositories?.complete ?? false;

  return (
    <section aria-label={`GitLab projects for ${workspace.name}`} className={`${card} flex flex-col gap-md`}>
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <h3 className="font-h3 text-h3 text-foreground">GitLab</h3>
        {complete
          ? <span className="font-label text-label bg-success-muted text-on-success-muted rounded-full px-md py-xs">{count} {count === 1 ? 'project' : 'projects'} bound</span>
          : <span className="font-label text-label text-foreground-muted">{count > 0 ? 'Setup not finished' : 'No projects bound'}</span>}
      </div>
      {count > 0 && repositories && (
        <ul className={`${sunken} flex flex-col gap-xs font-body text-body-sm text-foreground`}>
          {repositories.projects.map((p) => <li key={p.role}>{p.role} <span className="font-mono text-foreground-muted">#{p.project_id}</span></li>)}
        </ul>
      )}
      {!open && repositories && !complete && <div><button type="button" className={button.secondary} disabled={!can} onClick={() => setOpen(true)}>{count > 0 ? 'Finish setting up GitLab' : 'Set up GitLab'}</button></div>}
      {open && !complete && (
        <form className="flex flex-col gap-md" onSubmit={(e) => {
          e.preventDefault();
          const current = input();
          run(async () => setPreview({ input: current, plan: await api.gitlabPreview(workspace.id, current) }));
        }}>
          <label className="flex flex-col gap-xs font-label text-label text-foreground">GitLab URL
            <input className={field} required placeholder="https://gitlab.example.com" value={form.baseUrl} disabled={busy} onChange={(e) => edit({ baseUrl: e.target.value })} />
          </label>
          <label className="flex flex-col gap-xs font-label text-label text-foreground">Parent group
            <input className={field} required placeholder="my-org" value={form.parent} disabled={busy} onChange={(e) => edit({ parent: e.target.value })} />
          </label>
          <label className="flex flex-col gap-xs font-label text-label text-foreground">Product group
            <input className={field} required placeholder="bookmarks" value={form.group} disabled={busy} onChange={(e) => edit({ group: e.target.value })} />
          </label>
          <label className="flex items-center gap-sm font-label text-label text-foreground">
            <input type="checkbox" checked={form.create} disabled={busy} onChange={(e) => edit({ create: e.target.checked })} />
            Create this group if it does not exist
          </label>
          <p className="font-body text-body-sm text-foreground-muted">The access token is read from this computer’s credential store. It is never entered or shown here.</p>
          <div><button type="submit" className={preview ? button.secondary : button.primary} disabled={busy}>{busy && !preview ? 'Checking GitLab…' : 'Preview'}</button></div>
        </form>
      )}
      {error && <p role="alert" className="bg-danger-muted text-on-danger-muted rounded-md p-md font-body text-body-sm">{error}</p>}
      {open && !complete && preview && (
        <div className="flex flex-col gap-md">
          {preview.plan.blockers.map((b) => <p key={b} className="bg-danger-muted text-on-danger-muted rounded-md p-md font-body text-body-sm">{b}</p>)}
          {preview.plan.proposals.map((p) => <p key={p} className="bg-warning-muted text-on-warning-muted rounded-md p-md font-body text-body-sm">{p}</p>)}
          {preview.plan.items.length > 0 && (
            <ul className="flex flex-col gap-sm">
              {preview.plan.items.map((item) => (
                <li key={item.path} className={`${sunken} flex flex-col gap-xs`}>
                  <span className="font-label text-label text-foreground">{actionLabel[item.action]}: <span className="font-mono">{item.path}</span></span>
                  {item.steps.length > 0 && (
                    <ul className="list-disc pl-lg font-body text-body-sm text-foreground-muted">
                      {item.steps.map((s) => <li key={s}>{s}</li>)}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div>
            <button type="button" className={button.primary} disabled={busy || preview.plan.blockers.length > 0}
              onClick={() => run(async () => setRepositories(await api.gitlabApply(workspace.id, { ...preview.input, confirm: preview.plan.hash })))}>
              Confirm and create
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
