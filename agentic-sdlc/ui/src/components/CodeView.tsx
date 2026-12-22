import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { splitDiff } from '../diff.ts';
import type { Iteration, ManualFixRepository, RepositoryChange } from '../types.ts';
import { lineStyle } from './GateChanges.tsx';
import { button, card, field, note } from './ui.ts';

const STATUS: Record<string, { name: string; tone: string }> = {
  A: { name: 'added', tone: 'text-on-success-muted' }, M: { name: 'changed', tone: 'text-on-primary-muted' }, D: { name: 'deleted', tone: 'text-on-danger-muted' }, T: { name: 'type', tone: 'text-foreground-muted' },
};
const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');
const external = { target: '_blank', rel: 'noopener noreferrer' };

function Repository({ change, remote }: { change: RepositoryChange; remote: ManualFixRepository | undefined }) {
  const [filter, setFilter] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const files = change.files.filter((f) => f.path.toLowerCase().includes(filter.trim().toLowerCase()));
  const open = files.find((f) => f.path === picked) ?? files[0];
  const lines = splitDiff(change.diff).find((part) => part.path === open?.path)?.lines;
  // Until the branch is on GitLab there is nothing there to open.
  const web = remote && remote.state !== 'unpublished' ? remote.web : null;
  return (
    <section aria-label={`${change.role} code`} className="bg-surface border border-border rounded-lg overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-md px-lg py-md border-b border-border">
        <div>
          <h2 className="font-h2 text-h2 text-foreground capitalize">{change.role}</h2>
          <p className="font-label text-label text-foreground-muted">{change.files.length} {change.files.length === 1 ? 'file' : 'files'} changed since <span className="font-mono">{change.base}</span>, now at <span className="font-mono">{change.head.slice(0, 12)}</span></p>
        </div>
        <div className="flex flex-wrap gap-sm">
          {web && <a className={button.secondary} href={web.branch} {...external}>Open the branch in GitLab</a>}
          {web && <a className={button.primary} href={web.ide} {...external}>Edit in the GitLab Web IDE</a>}
          {!web && remote?.web && <a className={button.secondary} href={remote.web.project} {...external}>Open the project in GitLab</a>}
        </div>
      </header>
      {!web && remote?.web && <p className={`${note} px-lg py-sm border-b border-border bg-surface-sunken`}>This branch is only on this computer so far. It goes to GitLab with the merge request, or when you publish it for a manual fix.</p>}
      {change.files.length === 0 ? <p className={`${note} p-lg`}>No files changed.</p> : (
        <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] min-[1700px]:grid-cols-[420px_minmax(0,1fr)]">
          <div className="border-b lg:border-b-0 lg:border-r border-border p-md flex flex-col gap-sm min-w-0">
            <label className="sr-only" htmlFor={`filter-${change.role}`}>Find a file in the {change.role}</label>
            <input id={`filter-${change.role}`} className={field} placeholder="Find a file" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <ul className="max-h-[240px] lg:max-h-[62vh] overflow-y-auto flex flex-col" aria-label={`Changed ${change.role} files`}>
              {files.map((f) => (
                <li key={f.path}>
                  <button type="button" aria-current={f.path === open?.path || undefined} onClick={() => setPicked(f.path)}
                    className={`w-full flex items-baseline gap-sm rounded-sm px-sm py-xs text-left font-mono text-mono cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${f.path === open?.path ? 'bg-primary-muted' : 'hover:bg-surface-sunken'}`}>
                    <span className={`w-[7ch] shrink-0 ${STATUS[f.status]?.tone ?? 'text-foreground-muted'}`}>{STATUS[f.status]?.name ?? f.status}</span>
                    <span className="text-foreground break-all">{f.path}</span>
                  </button>
                </li>
              ))}
              {files.length === 0 && <li className={note}>No file matches.</li>}
            </ul>
          </div>
          {open && (
            <div className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-sm px-lg py-sm border-b border-border bg-surface-sunken">
                <h3 className="font-mono text-mono text-foreground break-all">{open.path}</h3>
                {web && open.status !== 'D' && <a className="font-label text-label text-primary underline" href={`${web.edit}${encodePath(open.path)}`} {...external}>Edit this file in GitLab</a>}
              </div>
              {lines
                ? <pre tabIndex={0} aria-label={`Changes in ${open.path}`} className="font-mono text-mono overflow-auto max-h-[68vh] py-sm">{lines.map((line, i) => <div key={i} className={`px-lg w-max min-w-full ${lineStyle(line)}`}>{line || ' '}</div>)}</pre>
                : <p className={`${note} p-lg`}>{change.truncated ? 'This change is too large to show here in full. The branch in GitLab has all of it.' : 'There are no lines to show for this file.'}</p>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** The code on the iteration's branches: what changed, line by line, and the way to GitLab to change it by hand. */
export function CodeView({ iteration }: { iteration: Iteration }) {
  const [changes, setChanges] = useState<RepositoryChange[] | null>(null);
  const [remotes, setRemotes] = useState<ManualFixRepository[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const live = iteration.mode === 'live';
  useEffect(() => {
    if (!live) return;
    let current = true;
    api.changes(iteration.id).then((c) => { if (current) { setChanges(c); setFailure(null); } }, (e: Error) => { if (current) setFailure(e.message); });
    // This one asks GitLab. Without an answer the code is still readable.
    api.manualFixStatus(iteration.id).then((r) => { if (current) setRemotes(r); }, () => undefined);
    return () => { current = false; };
  }, [iteration.id, iteration.revision, live]);

  if (!live) return <div className={card}><p className="font-body text-body text-foreground-muted">This is a simulated iteration, so no code is written. A live iteration shows its changed files here, with links to edit them in GitLab.</p></div>;
  if (failure) return <p role="alert" className="font-body text-body-sm text-on-danger-muted">The code could not be loaded: {failure}</p>;
  if (!changes) return <p className={note}>Loading the code…</p>;
  if (changes.length === 0) return <div className={card}><p className="font-body text-body text-foreground-muted">There is no code yet. It appears here once implementation starts, after the plan is approved at G4.</p></div>;
  return (
    <>
      {iteration.state !== 'MANUAL_FIX_REQUIRED' && <p className={note}>Commits you make in GitLab are brought in when the iteration waits for a manual fix. At a gate, request a fix instead.</p>}
      {changes.map((c) => <Repository key={c.role} change={c} remote={remotes.find((r) => r.role === c.role)} />)}
    </>
  );
}
