import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { diffLines } from '../diff.ts';
import { Markdown } from '../markdown.tsx';
import type { ArtifactVersion, GateViews, Iteration } from '../types.ts';
import { button, phaseLabels, sunken } from './ui.ts';

type Loaded = { kind: 'loading' } | { kind: 'failed'; message: string } | { kind: 'ready'; content: string; previous: string | null };
const rowStyle = { same: 'text-foreground-muted', added: 'bg-success-muted text-on-success-muted', removed: 'bg-danger-muted text-on-danger-muted' };
const sign = { same: ' ', added: '+', removed: '-' };

/** The documents a gate covers, readable where the decision is made. Showing one counts as reading it. */
export function GateDocuments({ iteration, paths, onViews }: { iteration: Pick<Iteration, 'id'>; paths: string[]; onViews?: (views: GateViews) => void }) {
  const [versions, setVersions] = useState<ArtifactVersion[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [viewed, setViewed] = useState<ReadonlySet<string>>(new Set());
  const [showChanges, setShowChanges] = useState(false);
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const key = paths.join('\n');

  useEffect(() => {
    let current = true;
    api.artifacts(iteration.id).then(
      (all) => { if (current) setVersions(all); },
      (e: Error) => { if (current) setFailure(e.message); },
    );
    return () => { current = false; };
  }, [iteration.id]);

  const covered = (versions ?? []).filter((v) => paths.includes(v.path));
  const open = covered.find((v) => v.path === selected) ?? covered[0];
  const previous = open ? versions?.find((v) => v.phase === open.phase && v.generation === open.generation - 1) : undefined;

  useEffect(() => {
    if (!open) return;
    let current = true;
    setLoaded({ kind: 'loading' });
    Promise.all([
      api.artifact(iteration.id, open.phase, open.generation),
      showChanges && previous ? api.artifact(iteration.id, open.phase, previous.generation) : Promise.resolve(null),
    ]).then(
      ([now, before]) => {
        if (!current) return;
        setLoaded({ kind: 'ready', content: now.content, previous: before?.content ?? null });
        setViewed((seen) => new Set(seen).add(open.path));
        // The service keeps the count, so that approval can wait for it. A failure here must not stop anyone reading.
        api.recordGateView(iteration.id, open.path).then((views) => onViews?.(views), () => undefined);
      },
      (e: Error) => { if (current) setLoaded({ kind: 'failed', message: e.message }); },
    );
    return () => { current = false; };
  }, [iteration.id, open?.path, showChanges, previous?.generation, key]);

  if (failure) return <p role="alert" className="font-body text-body-sm text-on-danger-muted">The documents could not be loaded here: {failure}. You can still decide, or read them in the Documents panel.</p>;
  if (!versions) return <p className="font-body text-body-sm text-foreground-muted">Loading the documents…</p>;
  if (covered.length === 0) return null;

  return (
    <div className="flex flex-col gap-sm">
      <div role="tablist" aria-label="Documents in this gate" className="flex flex-wrap gap-sm">
        {covered.map((v) => (
          <button key={v.path} type="button" role="tab" aria-selected={v.path === open?.path} className={v.path === open?.path ? button.primary : button.secondary}
            onClick={() => { setSelected(v.path); setShowChanges(false); }}>
            {phaseLabels[v.phase] ?? v.phase}{viewed.has(v.path) && <span aria-hidden="true"> ✓</span>}{viewed.has(v.path) && <span className="sr-only"> (viewed)</span>}
          </button>
        ))}
      </div>
      {open && previous && (
        <div>
          <button type="button" className={button.secondary} aria-pressed={showChanges} onClick={() => setShowChanges(!showChanges)}>
            {showChanges ? 'Show the document' : `Changes from version ${previous.generation}`}
          </button>
        </div>
      )}
      <div role="tabpanel" className={`${sunken} max-h-[360px] overflow-y-auto`}>
        {loaded.kind === 'loading' && <p className="font-body text-body-sm text-foreground-muted">Loading…</p>}
        {loaded.kind === 'failed' && <p role="alert" className="font-body text-body-sm text-on-danger-muted">This document could not be loaded: {loaded.message}</p>}
        {loaded.kind === 'ready' && loaded.previous === null && <Markdown text={loaded.content} />}
        {loaded.kind === 'ready' && loaded.previous !== null && (
          <div data-testid="diff" className="font-mono text-mono overflow-x-auto">
            {diffLines(loaded.previous, loaded.content).map((line, i) => (
              <div key={i} className={`flex gap-sm ${rowStyle[line.kind]}`}>
                <span aria-hidden="true" className="select-none w-[1ch]">{sign[line.kind]}</span>
                {line.kind !== 'same' && <span className="sr-only">{line.kind}:</span>}
                <span className="whitespace-pre-wrap">{line.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
