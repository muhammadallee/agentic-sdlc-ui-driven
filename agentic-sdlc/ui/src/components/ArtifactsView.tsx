import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { progress } from '../flow.ts';
import type { ArtifactVersion, GateId, Iteration, PhaseName, Role } from '../types.ts';
import { summaryOf, useArtifact } from '../useArtifact.ts';
import { ArtifactDialog } from './ArtifactDialog.tsx';
import { Select } from './Select.tsx';
import { button, card, note, phaseLabels } from './ui.ts';

const DECIDED = { APPROVED: 'Approved', SKIPPED: 'Skipped', NOT_APPLICABLE: 'Not needed' };

/** A later gate also covers what an earlier one approved. Only what still needs a decision is waiting. */
const waitsFor = (iteration: Iteration, version: ArtifactVersion, gate: GateId | undefined) =>
  Boolean(iteration.gate && version.path in iteration.gate.artifact_hashes && (iteration.gate.id === gate || !gate || !iteration.gates[gate]));

/** Where an artifact stands with the person who has to approve it. */
function standing(iteration: Iteration, version: ArtifactVersion, gate: GateId | undefined): { text: string; icon: string; tone: string } {
  if (waitsFor(iteration, version, gate)) return { text: `Waiting at ${iteration.gate?.id ?? ''}`, icon: 'pending_actions', tone: 'text-on-accent-muted' };
  const decision = gate && iteration.gates[gate];
  if (decision) return { text: `${DECIDED[decision.status]} at ${gate}`, icon: 'verified', tone: 'text-on-success-muted' };
  return { text: gate ? `Reviewed at ${gate}` : 'Not reviewed at a gate', icon: 'draft', tone: 'text-foreground-muted' };
}

/** Everything the iteration wrote, stage by stage: a summary here, and the whole of it in a dialog. */
export function ArtifactsView({ iteration, role, onReview }: { iteration: Iteration; role: Role; onReview: (mode: 'review' | 'fix') => void }) {
  const [versions, setVersions] = useState<ArtifactVersion[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  useEffect(() => {
    let current = true;
    api.artifacts(iteration.id).then(
      (list) => { if (current) { setVersions(list); setFailure(null); } },
      (e: Error) => { if (current) setFailure(e.message); },
    );
    return () => { current = false; };
  }, [iteration.id, iteration.revision]);

  const newest = (phase: PhaseName) => (versions ?? []).filter((v) => v.phase === phase).sort((a, b) => b.generation - a.generation);
  const stages = progress(iteration).steps
    .map((s) => ({ ...s, artifacts: s.phases.map((p) => newest(p).find((v) => v.current) ?? newest(p)[0]).filter((v) => v !== undefined) }))
    .filter((s) => s.artifacts.length > 0);
  const all = stages.flatMap((s) => s.artifacts);
  const gateOf = (phase: PhaseName) => stages.find((s) => s.phases.includes(phase))?.gate;
  const waiting = all.find((v) => waitsFor(iteration, v, gateOf(v.phase)));
  const open = versions?.find((v) => v.path === selected) ?? waiting ?? all.at(-1);
  const loaded = useArtifact(iteration.id, open?.phase, open?.generation);

  if (failure) return <p role="alert" className="font-body text-body-sm text-on-danger-muted">Artifacts could not be loaded: {failure}</p>;
  if (!versions) return <p className={note}>Loading the artifacts…</p>;
  if (!open) return <div className={card}><p className="font-body text-body text-foreground-muted">This iteration has not written any artifacts yet. The first one appears soon after you press Start.</p></div>;

  const state = standing(iteration, open, gateOf(open.phase));
  const underReview = waitsFor(iteration, open, gateOf(open.phase));
  const canDecide = role === 'owner' || role === 'approver';
  const siblings = newest(open.phase);
  const previous = siblings.some((v) => v.generation === open.generation - 1) ? open.generation - 1 : null;
  const summary = loaded.kind === 'ready' ? summaryOf(loaded.content) : null;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] min-[1700px]:grid-cols-[360px_minmax(0,1fr)] gap-lg items-start">
      <nav aria-label="Artifacts" className="bg-surface border border-border rounded-lg overflow-hidden lg:sticky lg:top-[72px] lg:max-h-[calc(100vh-88px)] lg:overflow-y-auto">
        {stages.map((stage) => (
          <section key={stage.name} aria-label={stage.name}>
            <h2 className="px-lg py-sm bg-surface-sunken border-b border-border font-label text-label text-foreground-muted">{stage.name}</h2>
            <ul className="divide-y divide-border border-b border-border">
              {stage.artifacts.map((v) => {
                const s = standing(iteration, v, stage.gate);
                const on = v.phase === open.phase;
                return (
                  <li key={v.phase}>
                    <button type="button" aria-current={on || undefined} onClick={() => setSelected(v.path)}
                      className={`w-full flex items-start gap-md px-lg py-md text-left cursor-pointer -outline-offset-2 ${on ? 'bg-primary-muted' : 'hover:bg-surface-sunken'}`}>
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
          </section>
        ))}
      </nav>
      <article aria-label={`${phaseLabels[open.phase]}, version ${open.generation}`} className="bg-surface border border-border rounded-lg min-w-0">
        <header className="flex flex-wrap items-center justify-between gap-md px-lg md:px-xl py-md border-b border-border">
          <div className="min-w-0">
            <h2 className="font-h2 text-h2 text-foreground">{phaseLabels[open.phase]}</h2>
            <p className={`font-label text-label ${state.tone}`}>{open.current ? state.text : open === siblings[0] ? 'The last version written. The phase runs again and will replace it.' : 'An earlier version, kept for comparison'}</p>
          </div>
          {siblings.length > 1 && (
            <div className="flex items-center gap-sm">
              <label htmlFor="artifact-version" className="sr-only">Version</label>
              <Select id="artifact-version" className="w-44" value={open.path} onChange={setSelected} options={siblings.map((v) => ({ value: v.path, label: `Version ${v.generation}${v.current ? ' (current)' : ''}` }))} />
            </div>
          )}
        </header>
        <div className="px-lg md:px-xl py-lg flex flex-col gap-lg">
          {loaded.kind === 'loading' && <p className={note}>Loading…</p>}
          {loaded.kind === 'failed' && <p role="alert" className="font-body text-body-sm text-on-danger-muted">This version could not be loaded: {loaded.message}</p>}
          {summary && (
            <section aria-label="Summary" className="flex flex-col gap-md max-w-[80ch]">
              <p className="font-body text-body text-foreground">{summary.lead || 'This artifact has no introduction. Open it to read it.'}</p>
              {summary.sections.length > 0 && (
                <div>
                  <h3 className="font-label text-label text-foreground-muted mb-sm">What it covers</h3>
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-xl gap-y-xs list-disc pl-lg font-body text-body-sm text-foreground">{summary.sections.map((s, i) => <li key={i}>{s}</li>)}</ul>
                </div>
              )}
            </section>
          )}
          <div className="flex flex-wrap gap-sm">
            <button type="button" className={underReview ? button.secondary : button.primary} onClick={() => setReading(true)}>View artifact</button>
            {underReview && (
              <>
                <button type="button" className={button.secondary} disabled={!canDecide} onClick={() => onReview('fix')}>Request changes</button>
                <button type="button" className={button.accent} onClick={() => onReview('review')}>Review at {iteration.gate?.id}</button>
              </>
            )}
          </div>
        </div>
      </article>
      {reading && <ArtifactDialog key={open.path} iterationId={iteration.id} version={open} previous={previous} onClose={() => setReading(false)} />}
    </div>
  );
}
