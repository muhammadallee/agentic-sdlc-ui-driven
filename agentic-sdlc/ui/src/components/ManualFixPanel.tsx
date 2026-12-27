import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { Iteration, ManualFixRepository, RepositoryChange, Role } from '../types.ts';
import { FormError } from './FormError.tsx';
import { button, card, sunken } from './ui.ts';

const POLL_MS = 5000;
const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

/** Changed files, the ones the failure names first. */
function candidates(files: RepositoryChange['files'], findings: string | null | undefined) {
  const named = (path: string) => (findings ?? '').includes(path);
  return [...files].sort((a, b) => Number(named(b.path)) - Number(named(a.path))).map((f) => ({ ...f, named: named(f.path) }));
}

export function ManualFixPanel({ iteration, role, act }: { iteration: Iteration; role: Role; act: (fn: () => Promise<unknown>) => void }) {
  const [repositories, setRepositories] = useState<ManualFixRepository[]>([]);
  const [changes, setChanges] = useState<RepositoryChange[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canAct = role === 'owner' || role === 'operator';

  useEffect(() => {
    let current = true;
    api.changes(iteration.id).then((found) => { if (current) setChanges(found); }, () => undefined);
    const look = () => api.manualFixStatus(iteration.id).then((found) => { if (current) setRepositories(found); }, () => undefined);
    void look();
    const timer = setInterval(() => void look(), POLL_MS);
    return () => { current = false; clearInterval(timer); };
  }, [iteration.id]);

  const send = (action: 'capture' | 'authorize') => act(() => api.manualFix(iteration.id, action, iteration.revision));
  const publish = async () => {
    setBusy(true);
    setProblem(null);
    try {
      setRepositories(await api.publishManualFix(iteration.id));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const bringIn = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await api.importManualFix(iteration.id);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      setBusy(false);
      return;
    }
    setBusy(false);
    send('capture');
  };

  const withWeb = repositories.filter((r) => r.web);
  const remoteChanged = withWeb.filter((r) => r.state === 'remote_changed');
  const unpublished = withWeb.filter((r) => r.state === 'unpublished');
  const editable = withWeb.filter((r) => r.state !== 'unpublished');

  return (
    <section aria-labelledby="manual-fix-heading" className={`${card} flex flex-col gap-md`}>
      <h2 id="manual-fix-heading" className="font-h3 text-h3 text-foreground">This needs a person</h2>
      <FormError>{problem}</FormError>
      <p className="font-body text-body-sm text-foreground">
        Verification still fails after {iteration.passes.used} implementation passes, and no more will run on their own.
        {iteration.mode === 'live' && withWeb.length === 0 && <> Fix the code on the iteration branch and push it, or allow one more pass. The push address is in <span className="font-mono">manual-fix-required.md</span>.</>}
        {withWeb.length > 0 && <> Fix the code in GitLab on the iteration branch, or allow one more pass. This page notices commits made there.</>}
      </p>
      {iteration.repeats_pass != null && <p className="font-body text-body-sm text-foreground">Pass {iteration.passes.used} failed in the same way as pass {iteration.repeats_pass}. One more pass will probably not help unless something changes first.</p>}
      {iteration.findings && (
        <pre tabIndex={0} aria-label="What failed" className={`${sunken} font-mono text-mono text-foreground whitespace-pre-wrap overflow-x-auto max-h-[280px]`}>{iteration.findings}</pre>
      )}

      {unpublished.length > 0 && (
        <div className={`${sunken} flex flex-col gap-sm`}>
          <p className="font-body text-body-sm text-foreground">The branch is only on this computer so far. Publishing puts <span className="font-mono">{unpublished[0]?.branch}</span> on GitLab, as a new branch. Nothing else there is changed.</p>
          <div><button type="button" className={button.secondary} disabled={!canAct || busy} onClick={() => void publish()}>Publish the branch to GitLab</button></div>
        </div>
      )}

      {editable.map((repo) => {
        const files = candidates(changes.find((c) => c.role === repo.role)?.files ?? [], iteration.findings);
        const web = repo.web;
        if (!web) return null;
        return (
          <div key={repo.role} className={`${sunken} flex flex-col gap-md`}>
            <div className="flex flex-wrap items-center justify-between gap-sm">
              <h3 className="font-h3 text-h3 text-foreground capitalize">{repo.role}</h3>
              <div className="flex flex-wrap gap-sm">
                <a className={button.secondary} href={web.branch} target="_blank" rel="noopener noreferrer">Open the branch in GitLab ({repo.role})</a>
                <a className={button.accent} href={web.ide} target="_blank" rel="noopener noreferrer">Fix it in the Web IDE ({repo.role})</a>
              </div>
            </div>
            <ul className="flex flex-col gap-xs">
              {files.map((file) => (
                <li key={file.path} className="font-mono text-mono break-all">
                  <a className="text-primary underline" href={`${web.edit}${encodePath(file.path)}`} target="_blank" rel="noopener noreferrer">Edit {file.path} in GitLab</a>
                  {file.named && <span className="text-foreground-muted"> named in the failure</span>}
                </li>
              ))}
            </ul>
          </div>
        );
      })}

      {remoteChanged.length > 0 && (
        <div role="status" className={`${sunken} flex flex-col gap-sm`}>
          {remoteChanged.map((repo) => (
            <p key={repo.role} className="font-body text-body-sm text-foreground">
              New commit on GitLab ({repo.role}): <span className="font-mono">{repo.remote_head?.slice(0, 8)}</span>
            </p>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-sm">
        {remoteChanged.length > 0 && (
          <button type="button" className={button.primary} disabled={!canAct || busy} onClick={() => void bringIn()}>Bring in the commits and verify</button>
        )}
        <button type="button" className={remoteChanged.length > 0 ? button.secondary : button.primary} disabled={role !== 'owner' && role !== 'operator'} onClick={() => send('capture')}>I pushed a fix, verify it</button>
        <button type="button" className={button.secondary} disabled={role !== 'owner' && role !== 'approver'} onClick={() => send('authorize')}>Allow one more pass</button>
      </div>
    </section>
  );
}
