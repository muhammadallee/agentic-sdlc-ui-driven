import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { save } from '../download.ts';
import { Markdown } from '../markdown.tsx';
import type { ArtifactVersion, GateId, Iteration, PhaseName, Role } from '../types.ts';
import { DocumentDiff } from './DocumentDiff.tsx';
import { Select } from './Select.tsx';
import { button, card, note, phaseLabels } from './ui.ts';

type Loaded = { kind: 'loading' } | { kind: 'failed'; message: string } | { kind: 'ready'; content: string; previous: string | null };
const GATE_OF: Partial<Record<PhaseName, GateId>> = {
  discovery: 'G0', requirements: 'G1', specify: 'G2', clarify_apply: 'G2', architecture_assess: 'G3', architecture_design: 'G3', planning: 'G4', implementation: 'G5', verification: 'G5',
};
const DECIDED = { APPROVED: 'Approved', SKIPPED: 'Skipped', NOT_APPLICABLE: 'Not needed' };

/** Where a document stands with the person who has to approve it. */
function standing(iteration: Iteration, version: ArtifactVersion): { text: string; icon: string; tone: string } {
  if (iteration.gate && version.path in iteration.gate.artifact_hashes) return { text: `Waiting at ${iteration.gate.id}`, icon: 'pending_actions', tone: 'text-on-accent-muted' };
  const gate = GATE_OF[version.phase];
  const decision = gate && iteration.gates[gate];
  if (decision) return { text: `${DECIDED[decision.status]} at ${gate}`, icon: 'verified', tone: 'text-on-success-muted' };
  return { text: gate ? `Reviewed at ${gate}` : 'Not reviewed at a gate', icon: 'draft', tone: 'text-foreground-muted' };
}

function useDocument(iterationId: string, version: ArtifactVersion | undefined, previous: number | null): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const phase = version?.phase;
  const generation = version?.generation;
  useEffect(() => {
    if (!phase || generation === undefined) return;
    let current = true;
    setLoaded({ kind: 'loading' });
    Promise.all([api.artifact(iterationId, phase, generation), previous === null ? null : api.artifact(iterationId, phase, previous)]).then(
      ([now, before]) => { if (current) setLoaded({ kind: 'ready', content: now.content, previous: before?.content ?? null }); },
      (e: Error) => { if (current) setLoaded({ kind: 'failed', message: e.message }); },
    );
    return () => { current = false; };
  }, [iterationId, phase, generation, previous]);
  return loaded;
}

/** Every document the iteration wrote: read it, compare versions, and review it when its gate is open. */
export function DocumentsView({ iteration, role, first, onReview }: { iteration: Iteration; role: Role; first?: string | null; onReview: (mode: 'review' | 'fix') => void }) {
  const [versions, setVersions] = useState<ArtifactVersion[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(first ?? null);
  const [compare, setCompare] = useState(false);
  useEffect(() => {
    let current = true;
    api.artifacts(iteration.id).then(
      (list) => { if (current) { setVersions(list); setFailure(null); } },
      (e: Error) => { if (current) setFailure(e.message); },
    );
    return () => { current = false; };
  }, [iteration.id, iteration.revision]);

  const newest = (phase: PhaseName) => (versions ?? []).filter((v) => v.phase === phase).sort((a, b) => b.generation - a.generation);
  const phases = [...new Set((versions ?? []).map((v) => v.phase))];
  const documents = phases.map((p) => newest(p).find((v) => v.current) ?? newest(p)[0]).filter((v) => v !== undefined);
  const waiting = documents.find((v) => iteration.gate && v.path in iteration.gate.artifact_hashes);
  const open = versions?.find((v) => v.path === selected) ?? waiting ?? documents.at(-1);
  const previous = open && versions?.some((v) => v.phase === open.phase && v.generation === open.generation - 1) ? open.generation - 1 : null;
  const comparing = compare && previous !== null;
  const loaded = useDocument(iteration.id, open, comparing ? previous : null);
  const select = (path: string) => { setSelected(path); setCompare(false); };

  if (failure) return <p role="alert" className="font-body text-body-sm text-on-danger-muted">Documents could not be loaded: {failure}</p>;
  if (!versions) return <p className={note}>Loading the documents…</p>;
  if (!open) return <div className={card}><p className="font-body text-body text-foreground-muted">This iteration has not written any documents yet. The first one, the requirements, appears soon after you press Start.</p></div>;

  const state = standing(iteration, open);
  const underReview = Boolean(iteration.gate && open.path in iteration.gate.artifact_hashes);
  const canDecide = role === 'owner' || role === 'approver';
  const siblings = newest(open.phase);
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] min-[1700px]:grid-cols-[340px_minmax(0,1fr)] gap-lg items-start">
      <nav aria-label="Documents" className="bg-surface border border-border rounded-lg overflow-hidden lg:sticky lg:top-[72px]">
        <ul className="divide-y divide-border">
          {documents.map((v) => {
            const s = standing(iteration, v);
            const on = v.phase === open.phase;
            return (
              <li key={v.phase}>
                <button type="button" aria-current={on || undefined} onClick={() => select(v.path)}
                  className={`w-full flex items-start gap-md px-lg py-md text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${on ? 'bg-primary-muted' : 'hover:bg-surface-sunken'}`}>
                  <span className={`material-symbols-outlined text-[18px] mt-px shrink-0 ${s.tone}`} aria-hidden="true">{s.icon}</span>
                  <span className="min-w-0">
                    <span className="block font-h3 text-h3 text-foreground">{phaseLabels[v.phase]}</span>
                    <span className="block font-label text-label text-foreground-muted">{s.text}{v.generation > 1 && `, version ${v.generation}`}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      <article aria-label={`${phaseLabels[open.phase]}, version ${open.generation}`} className="bg-surface border border-border rounded-lg min-w-0">
        <header className="flex flex-wrap items-center justify-between gap-md px-lg md:px-xl py-md border-b border-border">
          <div className="min-w-0">
            <h2 className="font-h2 text-h2 text-foreground">{phaseLabels[open.phase]}</h2>
            <p className={`font-label text-label ${state.tone}`}>{open.current ? state.text : open === siblings[0] ? 'The last version written. The phase runs again and will replace it.' : 'An earlier version, kept for comparison'}</p>
          </div>
          <div className="flex flex-wrap items-center gap-sm">
            {siblings.length > 1 && (
              <div className="flex items-center gap-sm">
                <label htmlFor="document-version" className="sr-only">Version</label>
                <Select id="document-version" className="w-44" value={open.path} onChange={select} options={siblings.map((v) => ({ value: v.path, label: `Version ${v.generation}${v.current ? ' (current)' : ''}` }))} />
              </div>
            )}
            {previous !== null && <button type="button" className={button.secondary} aria-pressed={compare} onClick={() => setCompare(!compare)}>{compare ? 'Show the document' : `Compare with version ${previous}`}</button>}
            <button type="button" className={button.secondary} disabled={loaded.kind !== 'ready'} onClick={() => { if (loaded.kind === 'ready') save(`${iteration.id}-${open.phase.replaceAll('_', '-')}-v${open.generation}.md`, new Blob([loaded.content], { type: 'text/markdown' })); }}>Download</button>
            {underReview && (
              <>
                <button type="button" className={button.secondary} disabled={!canDecide} onClick={() => onReview('fix')}>Request changes</button>
                <button type="button" className={button.accent} onClick={() => onReview('review')}>Review at {iteration.gate?.id}</button>
              </>
            )}
          </div>
        </header>
        <div className="px-lg md:px-xl py-lg max-w-[1100px]">
          {loaded.kind === 'loading' && <p className={note}>Loading…</p>}
          {loaded.kind === 'failed' && <p role="alert" className="font-body text-body-sm text-on-danger-muted">This version could not be loaded: {loaded.message}</p>}
          {loaded.kind === 'ready' && (loaded.previous === null
            ? <Markdown text={loaded.content} />
            : <><h3 className="font-label text-label text-foreground mb-sm">Changes from version {previous}</h3><DocumentDiff before={loaded.previous} after={loaded.content} /></>)}
        </div>
      </article>
    </div>
  );
}
