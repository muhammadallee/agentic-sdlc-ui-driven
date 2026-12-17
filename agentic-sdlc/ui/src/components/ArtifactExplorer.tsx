import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { diffLines } from '../diff.ts';
import type { ArtifactVersion, Iteration } from '../types.ts';
import { button, card, phaseLabels, sunken } from './ui.ts';

type Loaded =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | { kind: 'ready'; content: string; previous: string | null };

const rowStyle = { same: 'text-foreground-muted', added: 'bg-success-muted text-on-success-muted', removed: 'bg-danger-muted text-on-danger-muted' };
const sign = { same: ' ', added: '+', removed: '-' };

function VersionView({ iterationId, version, hasPrevious }: { iterationId: string; version: ArtifactVersion; hasPrevious: boolean }) {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const { phase, generation } = version;
  useEffect(() => {
    let current = true;
    Promise.all([
      api.artifact(iterationId, phase, generation),
      hasPrevious ? api.artifact(iterationId, phase, generation - 1) : Promise.resolve(null),
    ]).then(
      ([now, before]) => { if (current) setLoaded({ kind: 'ready', content: now.content, previous: before?.content ?? null }); },
      (e: Error) => { if (current) setLoaded({ kind: 'failed', message: e.message }); },
    );
    return () => { current = false; };
  }, [iterationId, phase, generation, hasPrevious]);

  if (loaded.kind === 'loading') return <p className="font-body text-body-sm text-foreground-muted">Loading…</p>;
  if (loaded.kind === 'failed') return <p role="alert" className="font-body text-body-sm text-on-danger-muted">This version could not be loaded: {loaded.message}</p>;
  if (loaded.previous === null) return <pre className={`${sunken} font-mono text-mono text-foreground whitespace-pre-wrap overflow-x-auto`}>{loaded.content}</pre>;
  return (
    <div className="flex flex-col gap-sm">
      <h3 className="font-label text-label text-foreground">Changes from version {generation - 1}</h3>
      <div data-testid="diff" className={`${sunken} font-mono text-mono overflow-x-auto`}>
        {diffLines(loaded.previous, loaded.content).map((line, i) => (
          <div key={i} className={`flex gap-sm ${rowStyle[line.kind]}`}>
            <span aria-hidden="true" className="select-none w-[1ch]">{sign[line.kind]}</span>
            {line.kind !== 'same' && <span className="sr-only">{line.kind}:</span>}
            <span className="whitespace-pre-wrap">{line.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ArtifactExplorer({ iteration }: { iteration: Iteration }) {
  const [versions, setVersions] = useState<ArtifactVersion[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    api.artifacts(iteration.id).then(
      (list) => { if (current) { setVersions(list); setFailure(null); } },
      (e: Error) => { if (current) setFailure(e.message); },
    );
    return () => { current = false; };
  }, [iteration.id, iteration.revision]);

  const open = versions?.find((v) => v.path === selected);
  return (
    <section aria-labelledby="documents-heading" className={`${card} flex flex-col gap-md lg:col-span-2`}>
      <h2 id="documents-heading" className="font-h3 text-h3 text-foreground">Documents</h2>
      {failure && <p role="alert" className="font-body text-body-sm text-on-danger-muted">Documents could not be loaded: {failure}</p>}
      {versions?.length === 0 && <p className="font-body text-body-sm text-foreground-muted">This iteration has not produced any documents yet.</p>}
      {versions && versions.length > 0 && (
        <ul className="flex flex-wrap gap-sm">
          {versions.map((v) => (
            <li key={v.path}>
              <button type="button" className={v.path === selected ? button.primary : button.secondary} aria-pressed={v.path === selected} onClick={() => setSelected(v.path)}>
                {phaseLabels[v.phase]}, version {v.generation}{v.current ? ' (current)' : ''}
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && <VersionView key={open.path} iterationId={iteration.id} version={open} hasPrevious={versions?.some((v) => v.phase === open.phase && v.generation === open.generation - 1) ?? false} />}
    </section>
  );
}
