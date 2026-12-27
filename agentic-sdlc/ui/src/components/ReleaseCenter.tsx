import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../api.ts';
import type { Release, ReleasePreview, ReleaseState, Role, Workspace } from '../types.ts';
import { FormError } from './FormError.tsx';
import { button, card, field, page, sunken } from './ui.ts';

const short = (sha: string) => sha.slice(0, 12);
const roleLabel = { frontend: 'frontend', backend: 'backend', orchestration: 'orchestration' };

function tone(state: ReleaseState): string {
  if (state === 'PUBLISHED') return 'bg-success-muted text-on-success-muted';
  if (state === 'BLOCKED' || state === 'PARTIAL_TAG' || state === 'PARTIAL_PUBLISH') return 'bg-danger-muted text-on-danger-muted';
  if (state === 'CANCELED') return 'bg-surface-sunken text-foreground-muted';
  return 'bg-primary-muted text-on-primary-muted';
}

function ReleaseCard({ release, canDecide, onCommand }: { release: Release; canDecide: boolean; onCommand: (type: 'resume' | 'unblock' | 'cancel') => void }) {
  const actions: { type: 'resume' | 'unblock' | 'cancel'; label: string; style: string }[] = [];
  if (release.state === 'BLOCKED') actions.push({ type: 'unblock', label: 'Check again', style: button.primary });
  if (release.state === 'PARTIAL_TAG') actions.push({ type: 'resume', label: 'Create the remaining tags', style: button.primary });
  if (release.state === 'PARTIAL_PUBLISH') actions.push({ type: 'resume', label: 'Finish publishing', style: button.primary });
  if (['AUTHORIZED', 'WAITING_MERGES', 'PREPARING_DOCS', 'WAITING_PIPELINES', 'READY_TO_TAG', 'BLOCKED'].includes(release.state)) actions.push({ type: 'cancel', label: 'Cancel release', style: button.secondary });

  return (
    <section aria-label={`Release ${release.id}`} className={`${card} flex flex-col gap-md`}>
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <h3 className="font-h3 text-h3 text-foreground"><span className="font-mono">{release.id}</span> version {release.version}</h3>
        <span data-testid="release-state" className={`font-label text-label rounded-full px-md py-xs ${tone(release.state)}`}>{release.state}</span>
      </div>
      <p role="status" className="font-body text-body-sm text-foreground whitespace-pre-line break-words">{release.status}</p>
      <ul className={`${sunken} flex flex-col gap-xs font-body text-body-sm text-foreground`}>
        {release.components.map((c) => (
          <li key={c.role}>
            {roleLabel[c.role]}: {c.changed ? <>changed, <span className="font-mono">{short(c.candidate)}</span></> : <>unchanged, stays at <span className="font-mono">{short(c.candidate)}</span></>}
            {release.evidence[c.role] && <span className="text-foreground-muted"> · passed in pipeline #{release.evidence[c.role]?.pipeline_id}</span>}
          </li>
        ))}
      </ul>
      <p className="font-body text-body-sm text-foreground-muted">
        Authorized by {release.authorized_by.id} for {release.iterations.length > 0 ? release.iterations.map((i) => `${i.id} ${i.title}`).join(', ') : 'commits accepted by hand'}.
      </p>
      {release.assets.length > 0 && (
        <div className="flex flex-col gap-xs">
          <h4 className="font-label text-label text-foreground">Published files</h4>
          <ul className="flex flex-col gap-xs font-body text-body-sm text-foreground">
            {release.assets.map((a) => (
              <li key={a.name} className="break-all">
                <span>{a.name}</span> <span className="font-mono text-foreground-muted">sha256 {a.sha256}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {actions.length > 0 && (
        <div className="flex flex-wrap gap-sm">
          {actions.map((a) => <button key={a.type} type="button" className={a.style} disabled={!canDecide} onClick={() => onCommand(a.type)}>{a.label}</button>)}
        </div>
      )}
    </section>
  );
}

function NextRelease({ workspace, canDecide, onAuthorized }: { workspace: Workspace; canDecide: boolean; onAuthorized: () => void }) {
  /** What is on screen, together with the out-of-band commits it was computed for. */
  const [shown, setShown] = useState<{ preview: ReleasePreview; accepted: string[] } | null>(null);
  const [version, setVersion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    fn().catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const review = (accepted: string[]) => run(async () => {
    const preview = await api.releasePreview(workspace.id, accepted);
    setShown({ preview, accepted });
    setVersion(preview.version);
  });
  const authorize = () => {
    if (!shown) return;
    run(async () => {
      try {
        await api.authorizeRelease(workspace.id, { version, confirm: shown.preview.hash, accept_commits: shown.accepted });
      } catch (e) {
        // What was on screen is no longer what would be released.
        if (e instanceof ApiError && e.status === 409) setShown(null);
        throw e;
      }
      setShown(null);
      onAuthorized();
    });
  };

  if (!shown) {
    return (
      <div className={`${card} flex flex-col gap-md items-start`}>
        <FormError>{error}</FormError>
        <p className="font-body text-body text-foreground-muted max-w-[80ch]">A release collects the finished iterations that were merged. You see everything in it, and choose the version, before you authorize it.</p>
        <button type="button" className={button.primary} disabled={busy} onClick={() => review([])}>{busy ? 'Checking GitLab…' : 'Review the next release'}</button>
      </div>
    );
  }
  const { preview, accepted } = shown;
  const commits = [...new Set([...accepted, ...preview.unapproved.map((c) => c.sha)])];
  return (
    <section aria-label={`Next release for ${workspace.name}`} className={`${card} flex flex-col gap-md`}>
      <h3 className="font-h3 text-h3 text-foreground">Next release</h3>
      <FormError>{error}</FormError>
      {preview.iterations.length > 0 ? (
        <ul className="flex flex-col gap-xs font-body text-body-sm text-foreground">
          {preview.iterations.map((i) => <li key={i.id}><span className="font-mono">{i.id}</span> {i.title}</li>)}
        </ul>
      ) : (
        <p className="font-body text-body-sm text-foreground-muted">No completed iterations are waiting for a release.</p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left font-body text-body-sm text-foreground">
          <caption className="sr-only">Repositories in this release</caption>
          <thead>
            <tr className="text-foreground-muted">
              <th scope="col" className="font-label text-label py-xs pr-md">Repository</th>
              <th scope="col" className="font-label text-label py-xs pr-md">Since the last release</th>
              <th scope="col" className="font-label text-label py-xs pr-md">From</th>
              <th scope="col" className="font-label text-label py-xs">To</th>
            </tr>
          </thead>
          <tbody>
            {preview.components.map((c) => (
              <tr key={c.role} className="border-t border-border">
                <th scope="row" className="font-normal py-xs pr-md">{roleLabel[c.role]}</th>
                <td className="py-xs pr-md">{c.changed ? `Changed, ${c.commits} ${c.commits === 1 ? 'commit' : 'commits'}` : 'Unchanged'}</td>
                <td className="font-mono py-xs pr-md">{short(c.baseline)}</td>
                <td className="font-mono py-xs">{short(c.candidate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={`${sunken} flex flex-col gap-xs`}>
        <h4 className="font-label text-label text-foreground">Pipeline jobs that must pass before anything is tagged</h4>
        {preview.required_jobs ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-md gap-y-xs font-body text-body-sm">
            {Object.entries(preview.required_jobs).map(([name, jobs]) => (
              <div key={name} className="contents">
                <dt className="text-foreground-muted">{name}</dt>
                <dd className="text-foreground">{jobs.join(', ')}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="font-body text-body-sm text-foreground">This workspace has no release profile. A release authorized now will stop before tagging, because nothing says which jobs must pass.</p>
        )}
      </div>
      {preview.problems.map((p) => <p key={p} className="bg-danger-muted text-on-danger-muted rounded-md p-md font-body text-body-sm">{p}</p>)}
      {commits.length > 0 && (
        <fieldset className="flex flex-col gap-sm">
          <legend className="font-label text-label text-foreground">Commits that did not come from a selected iteration</legend>
          {commits.map((sha) => (
            <label key={sha} className="flex items-center gap-sm font-body text-body-sm text-foreground">
              <input type="checkbox" checked={accepted.includes(sha)} disabled={busy || !canDecide}
                onChange={(e) => review(e.target.checked ? [...accepted, sha] : accepted.filter((other) => other !== sha))} />
              <span>I have looked at <span className="font-mono">{short(sha)}</span> and want it in this release</span>
            </label>
          ))}
        </fieldset>
      )}
      <label className="flex flex-col gap-xs font-label text-label text-foreground max-w-[240px]">Version
        <input className={field} value={version} disabled={busy} onChange={(e) => setVersion(e.target.value)} />
      </label>
      <p className="font-body text-body-sm text-foreground-muted">Authorizing starts the release. The release notes and their attachments go to a merge request first. After that the changed repositories are tagged and published.</p>
      <p id="authorize-note" className="font-body text-body-sm text-foreground">This publishes without asking again once every job above has passed.</p>
      <div className="flex flex-wrap gap-sm">
        <button type="button" className={button.primary} aria-describedby="authorize-note" disabled={busy || !canDecide || preview.problems.length > 0} onClick={authorize}>Authorize release {version}</button>
        <button type="button" className={button.secondary} disabled={busy} onClick={() => setShown(null)}>Close</button>
      </div>
    </section>
  );
}

const OVER: readonly ReleaseState[] = ['PUBLISHED', 'CANCELED'];

export function ReleaseCenter({ workspaces, role }: { workspaces: Workspace[]; role: Role }) {
  const [releases, setReleases] = useState<Release[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(() => {
    api.releases().then(
      (list) => setReleases(list),
      (e: Error) => setError(e.message),
    );
  }, []);
  useEffect(() => {
    // Polled: what a release is waiting for changes without the release changing state.
    refresh();
    const timer = window.setInterval(refresh, 2000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const canDecide = role === 'owner' || role === 'approver';
  const command = (release: Release, type: 'resume' | 'unblock' | 'cancel') => {
    setError(null);
    api.releaseCommand(release.id, type, release.revision).then(refresh, (e: Error) => {
      setError(e.message);
      refresh();
    });
  };

  return (
    <div className={page}>
      <h1 className="font-display text-display text-foreground">Releases</h1>
      {error && <p role="alert" className="bg-warning-muted text-on-warning-muted rounded-md p-md font-body text-body-sm">{error}</p>}
      {workspaces.length === 0 && <div className={card}><p className="font-body text-body text-foreground-muted">Releases belong to a product workspace, and there are none yet.</p></div>}
      {workspaces.map((w) => {
        const mine = (releases ?? []).filter((r) => r.workspace_id === w.id).reverse();
        return (
          <section key={w.id} aria-label={`Releases for ${w.name}`} className="flex flex-col gap-md">
            <h2 className="font-h2 text-h2 text-foreground">{w.name}</h2>
            {releases && !mine.some((r) => !OVER.includes(r.state)) && <NextRelease workspace={w} canDecide={canDecide} onAuthorized={refresh} />}
            {mine.map((r) => <ReleaseCard key={r.id} release={r} canDecide={canDecide} onCommand={(type) => command(r, type)} />)}
          </section>
        );
      })}
    </div>
  );
}
