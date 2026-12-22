import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { Iteration, RepositoryChange } from '../types.ts';
import { sunken } from './ui.ts';

const STATUS: Record<string, string> = { A: 'added', M: 'changed', D: 'deleted', T: 'type changed' };
export const lineStyle = (line: string) => (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') ? 'text-foreground-muted font-semibold'
  : line.startsWith('+') ? 'bg-success-muted text-on-success-muted'
    : line.startsWith('-') ? 'bg-danger-muted text-on-danger-muted'
      : line.startsWith('@@') ? 'text-primary' : 'text-foreground-muted');

/** The code a final gate covers: which files each repository changed, and the lines. */
export function GateChanges({ iteration }: { iteration: Pick<Iteration, 'id'> }) {
  const [changes, setChanges] = useState<RepositoryChange[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    api.changes(iteration.id).then(
      (found) => { if (current) setChanges(found); },
      (e: Error) => { if (current) setFailure(e.message); },
    );
    return () => { current = false; };
  }, [iteration.id]);

  if (failure) return <p role="alert" className="font-body text-body-sm text-on-danger-muted">The code changes could not be loaded here: {failure}</p>;
  if (!changes || changes.length === 0) return null;
  return (
    <div className="flex flex-col gap-sm">
      <h3 className="font-label text-label text-foreground">Code this iteration changed</h3>
      {changes.map((change) => (
        <section key={change.role} aria-label={`${change.role} changes`} className={`${sunken} flex flex-col gap-sm`}>
          <p className="font-label text-label text-foreground">
            <span className="capitalize">{change.role}</span>
            <span className="font-mono text-mono text-foreground-muted"> · {change.head.slice(0, 12)} against {change.base}</span>
          </p>
          {change.files.length === 0 && <p className="font-body text-body-sm text-foreground-muted">No files changed.</p>}
          <ul className="flex flex-col gap-xs">
            {change.files.map((file) => (
              <li key={file.path} className="flex gap-sm font-mono text-mono">
                <span className="text-foreground-muted w-[7ch]">{STATUS[file.status] ?? file.status}</span>
                <span className="text-foreground break-all">{file.path}</span>
              </li>
            ))}
          </ul>
          {change.truncated && <p className="font-body text-body-sm text-foreground-muted">This change is too large to show in full. The merge request in GitLab has all of it.</p>}
          {change.diff && (
            <details>
              <summary className="font-label text-label text-foreground-muted cursor-pointer">Show the lines</summary>
              <pre data-testid="code-diff" tabIndex={0} aria-label={`${change.role} diff`} className="font-mono text-mono overflow-auto max-h-[320px] mt-xs">
                {change.diff.split('\n').map((line, i) => <div key={i} className={lineStyle(line)}>{line || ' '}</div>)}
              </pre>
            </details>
          )}
        </section>
      ))}
    </div>
  );
}
