import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { save } from '../download.ts';
import { between, currentStep, duration } from '../flow.ts';
import { mustApproveAgain, standing } from '../standing.ts';
import type { ArtifactVersion, GateId, Iteration, IterationWork, Role } from '../types.ts';
import { summaryOf, useArtifact } from '../useArtifact.ts';
import { ArtifactDialog } from './ArtifactDialog.tsx';
import { TimeAndCost } from './TimeAndCost.tsx';
import { button, card, field, note, phaseLabels, sunken } from './ui.ts';

const usd = (value: number) => `$${value.toFixed(2)}`;
const gateStatus = { APPROVED: 'approved', SKIPPED: 'skipped', NOT_APPLICABLE: 'not needed' };
const runTone = { running: 'bg-primary-muted text-on-primary-muted', succeeded: 'bg-success-muted text-on-success-muted', failed: 'bg-danger-muted text-on-danger-muted', interrupted: 'bg-warning-muted text-on-warning-muted' };
type Act = (fn: () => Promise<unknown>) => void;

function Spending({ iteration, work, role, act }: { iteration: Iteration; work: IterationWork | null; role: Role; act: Act }) {
  const [amount, setAmount] = useState('');
  const { limit_usd, spent_usd, reserved_usd = 0 } = work?.budget ?? { limit_usd: iteration.settings?.iteration_budget_usd ?? 0, spent_usd: 0 };
  const committed = spent_usd + reserved_usd;
  const value = Number(amount);
  const allowed = role === 'owner' || role === 'approver';
  return (
    <section aria-labelledby="spending-heading" className={`${card} flex flex-col gap-md min-[1700px]:order-3`}>
      <h2 id="spending-heading" className="font-h3 text-h3 text-foreground">Spending</h2>
      <p data-testid="spending" className="font-body text-body text-foreground"><span className="font-mono tabular-nums">{usd(spent_usd)} of {usd(limit_usd)}</span> spent on agents for this iteration.</p>
      <div className="h-2 rounded-full bg-surface-sunken border border-border overflow-hidden" aria-hidden="true">
        <div className={`h-full ${committed >= limit_usd ? 'bg-danger' : 'bg-primary'}`} style={{ width: `${Math.min(100, (committed / limit_usd) * 100)}%` }} />
      </div>
      <p className={note}>{reserved_usd > 0 ? `${usd(reserved_usd)} reserved for running or interrupted agents. Check interrupted runs before raising the limit.` : 'Each new agent reserves up to its per-run limit from the remaining funds.'}</p>
      <form className="flex flex-wrap items-end gap-sm" onSubmit={(e) => {
        e.preventDefault();
        if (!(value > 0)) return;
        act(() => api.raiseBudget(iteration.id, value, iteration.revision));
        setAmount('');
      }}>
        <label className="flex flex-col gap-xs font-label text-label text-foreground">
          Add to the limit (USD)
          <input className={field} type="number" min="0.01" step="any" value={amount} disabled={!allowed} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <button type="submit" className={`${button.secondary} min-h-10`} disabled={!allowed || !(value > 0)}>Raise the limit</button>
      </form>
      {!allowed && <p className={note}>Only an owner or approver can raise the limit.</p>}
    </section>
  );
}

function AgentActivity({ work, practice }: { work: IterationWork; practice: boolean }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const running = work.runs.filter((r) => r.status === 'running').length;
  return (
    <section aria-labelledby="runs-heading" className="flex flex-col gap-md">
      <div className="flex flex-wrap items-center justify-between gap-md">
        <h2 id="runs-heading" className="font-h2 text-h2 text-foreground">Agent activity</h2>
        <span className="font-label text-label text-foreground-muted tabular-nums">{running > 0 ? `${running} working now` : `${work.runs.length} ${work.runs.length === 1 ? 'run' : 'runs'}`}</span>
      </div>
      {work.runs.length === 0 ? <div className={card}><p className={note}>{practice ? 'This is a practice run, so no agent was called.' : 'No agent has run for this iteration.'}</p></div> : (
        <ul aria-label="Agent runs" className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 min-[1700px]:grid-cols-4 gap-lg items-start">
          {[...work.runs].reverse().map((run) => {
            const time = between(run.started_at, run.status === 'running' ? new Date().toISOString() : run.ended_at);
            const pkg = work.packages?.find((p) => p.id === run.label);
            const shown = open.has(run.id);
            return (
              <li key={run.id} className={`${card} flex flex-col gap-sm`}>
                <div className="flex items-start justify-between gap-sm">
                  <div className="min-w-0">
                    <h3 className="font-h3 text-h3 text-foreground break-words">{pkg?.title ?? run.label}</h3>
                    <p className="font-label text-label text-foreground-muted">{pkg ? `${run.label}, ${pkg.repository}` : (phaseLabels[run.phase] ?? run.phase)}</p>
                  </div>
                  <span className={`shrink-0 font-label text-label px-sm py-xs rounded-full ${runTone[run.status]}`}>{run.status}</span>
                </div>
                <div className="flex items-center justify-between gap-sm pt-sm border-t border-border">
                  <span className="font-mono text-mono text-foreground-muted tabular-nums">{time !== null && `${duration(time)}, `}{usd(run.cost_usd)}{run.status === 'running' || run.status === 'interrupted' ? ' reserved' : ''}</span>
                  {run.error && <button type="button" className="font-label text-label text-primary underline cursor-pointer" aria-expanded={shown} onClick={() => { const next = new Set(open); if (!next.delete(run.id)) next.add(run.id); setOpen(next); }}>{shown ? 'Hide the reason' : 'Why it stopped'}</button>}
                </div>
                {run.error && shown && <p className={`${sunken} font-body text-body-sm text-on-danger-muted whitespace-pre-wrap break-words`}>{run.error}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function ArtifactRow({ iteration, version, gate, onView }: { iteration: Iteration; version: ArtifactVersion; gate: GateId | undefined; onView: () => void }) {
  const loaded = useArtifact(iteration.id, version.phase, version.generation);
  const { text, icon, tone } = standing(iteration, version, gate);
  return (
    <li className="flex items-start justify-between gap-md py-md">
      <span className="flex items-start gap-sm min-w-0">
        <span className={`material-symbols-outlined text-[18px] mt-px shrink-0 ${tone}`} aria-hidden="true">{icon}</span>
        <span className="min-w-0">
          <span className="block font-body text-body text-foreground">{phaseLabels[version.phase]}{version.generation > 1 && <span className="text-foreground-muted">, version {version.generation}</span>}</span>
          <span className={`block font-label text-label ${tone}`}>{text}</span>
          {loaded.kind === 'ready' && <span className="mt-xs font-body text-body-sm text-foreground-muted break-words line-clamp-3">{summaryOf(loaded.content).lead}</span>}
        </span>
      </span>
      <button type="button" className={button.secondary} aria-label={`View ${phaseLabels[version.phase]}`} onClick={onView}>View</button>
    </li>
  );
}

/** What the stage the work is at has written. The Artifacts page has the ones of every stage. */
function Artifacts({ iteration, onAll }: { iteration: Iteration; onAll: () => void }) {
  const [versions, setVersions] = useState<ArtifactVersion[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [shown, setShown] = useState<ArtifactVersion | null>(null);
  const stage = currentStep(iteration);
  useEffect(() => { setVersions(null); }, [iteration.id]);
  useEffect(() => {
    let current = true;
    setFailure(null);
    api.artifacts(iteration.id).then((v) => { if (current) setVersions(v); }, (e: Error) => { if (current) setFailure(e.message); });
    return () => { current = false; };
  }, [iteration.id, iteration.revision, tries]);
  const here = (versions ?? []).filter((v) => v.current && stage.phases.includes(v.phase));
  return (
    <section aria-labelledby="artifacts-heading" className={`${card} flex flex-col gap-md min-[1700px]:order-4`}>
      <h2 id="artifacts-heading" className="font-h3 text-h3 text-foreground">Artifacts of this stage</h2>
      <p className={note}>{stage.name}</p>
      {failure ? (
        <div className="flex flex-wrap items-center gap-md">
          <p role="alert" className="font-body text-body-sm text-on-danger-muted">The artifacts could not be loaded: {failure}</p>
          <button type="button" className={button.secondary} onClick={() => setTries(tries + 1)}>Try again</button>
        </div>
      ) : !versions ? <p className={note}>Loading the artifacts…</p> : here.length === 0 ? <p className={note}>Nothing has been written in this stage yet.</p> : (
        <ul className="divide-y divide-border border-y border-border">
          {here.map((v) => <ArtifactRow key={v.path} iteration={iteration} version={v} gate={stage.gate} onView={() => setShown(v)} />)}
        </ul>
      )}
      <div className="mt-auto pt-sm"><button type="button" className="font-label text-label text-primary underline cursor-pointer" onClick={onAll}>See the artifacts of all stages</button></div>
      {shown && <ArtifactDialog iterationId={iteration.id} version={shown} previous={versions?.some((v) => v.phase === shown.phase && v.generation === shown.generation - 1) ? shown.generation - 1 : null} onClose={() => setShown(null)} />}
    </section>
  );
}

function Attempts({ work }: { work: IterationWork | null }) {
  return (
    <section aria-labelledby="attempts-heading" className={`${card} flex flex-col gap-md min-[1700px]:order-5`}>
      <h2 id="attempts-heading" className="font-h3 text-h3 text-foreground">Attempts</h2>
      {!work ? <p className={note}>Loading…</p> : work.attempts.length === 0 ? <p className={note}>No phase has finished an attempt yet.</p> : (
        <ul aria-label="Attempts" className="flex flex-col divide-y divide-border max-h-[420px] overflow-y-auto" tabIndex={0}>
          {[...work.attempts].reverse().map((a) => (
            <li key={a.id} className="py-sm flex flex-col gap-xs">
              <span className="flex flex-wrap items-baseline justify-between gap-x-md font-body text-body-sm">
                <span className="text-foreground">{phaseLabels[a.phase] ?? a.phase} <span className={a.status === 'succeeded' ? 'text-on-success-muted' : 'text-on-danger-muted'}>{a.status}</span></span>
                <time className="font-label text-label text-foreground-muted" dateTime={a.started_at}>{new Date(a.started_at).toLocaleString()}</time>
              </span>
              {a.error && <span className="font-body text-body-sm text-on-danger-muted whitespace-pre-wrap break-words">{a.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Handoff({ iteration, role, act }: { iteration: Iteration; role: Role; act: Act }) {
  const allowed = role === 'owner' || role === 'operator';
  const atRest = iteration.state === 'PAUSED' || iteration.state === 'BLOCKED';
  const download = () => act(async () => { await api.exportHandoff(iteration.id); const { name, content } = await api.downloadPackage(iteration.id); save(name, content); });
  return (
    <section aria-labelledby="handoff-heading" className={`${card} flex flex-col gap-md min-[1700px]:order-6`}>
      <h2 id="handoff-heading" className="font-h3 text-h3 text-foreground">Continue on another computer</h2>
      {iteration.mode !== 'live' ? <p className={note}>Only a live iteration can be handed off. Use Export package to move this one.</p> : iteration.handed_off_at ? (
        <>
          <p className="font-body text-body-sm text-foreground">If the download did not arrive, you can get the package again.</p>
          <div><button type="button" className={button.secondary} disabled={!allowed} onClick={download}>Download the package again</button></div>
        </>
      ) : (
        <>
          <p className="font-body text-body-sm text-foreground">The code is pushed to a handoff branch and you get the package of this iteration. After that this computer stops working on {iteration.id}. On the other computer, choose Import package and pick the zip.</p>
          <div><button type="button" className={button.secondary} disabled={!allowed || !atRest} onClick={download}>Hand off to another computer</button></div>
          {!atRest && <p className={note}>Pause the iteration first.</p>}
        </>
      )}
    </section>
  );
}

function Decisions({ iteration }: { iteration: Iteration }) {
  const gates = Object.entries(iteration.gates);
  return (
    <section aria-labelledby="decisions-heading" className={`${card} flex flex-col gap-md`}>
      <h2 id="decisions-heading" className="font-h3 text-h3 text-foreground">Decisions</h2>
      {gates.length === 0 ? <p className={note}>Nothing has been decided yet.</p> : (
        <ul className="flex flex-col divide-y divide-border">
          {gates.map(([gate, g]) => (
            <li key={gate} className="py-sm font-body text-body-sm text-foreground">
              <span className="font-mono">{gate}</span> {gateStatus[g.status]}, {g.status === 'NOT_APPLICABLE' ? 'confirmed by' : 'by'} {g.actor_id} on {new Date(g.timestamp).toLocaleString()}
              {mustApproveAgain(iteration, gate) && <span className="block text-on-accent-muted">What it covers has changed since, so it needs approval again.</span>}
              {g.status === 'APPROVED' && (g.artifact_hashes ? (
                <details className="mt-xs">
                  <summary className="font-label text-label text-foreground-muted cursor-pointer">Approved file versions</summary>
                  <ul className="flex flex-col gap-xs mt-xs">{Object.entries(g.artifact_hashes).map(([path, hash]) => <li key={path} className="font-mono text-mono text-foreground break-all">{path} <span className="text-foreground-muted">{hash.slice(0, 12)}</span></li>)}</ul>
                </details>
              ) : <span className="block text-foreground-muted">Which file versions this covered was not kept at the time.</span>)}
              {(g.comment || g.rationale) && <span className="block text-foreground-muted break-words">{g.comment ?? g.rationale}</span>}
            </li>
          ))}
        </ul>
      )}
      {iteration.inherited_architecture && <p className="font-body text-body-sm text-foreground">Keeps the architecture approved in <span className="font-mono">{iteration.inherited_architecture.iteration_id}</span>. This fix does not change it.</p>}
    </section>
  );
}

function Request({ iteration }: { iteration: Iteration }) {
  const s = iteration.settings;
  return (
    <section aria-labelledby="request-heading" className={`${card} flex flex-col gap-md`}>
      <h2 id="request-heading" className="font-h3 text-h3 text-foreground">What was asked for</h2>
      <p className="font-body text-body text-foreground whitespace-pre-wrap break-words max-w-[80ch]">{iteration.requirements}</p>
      {iteration.scope && <p className="font-body text-body text-foreground">Builds {iteration.scope.builds === 'both' ? 'a backend and a frontend' : `the ${iteration.scope.builds} only`}. <span className="text-foreground-muted">{iteration.scope.reason}</span></p>}
      {iteration.service?.decision && (
        <p className="font-body text-body text-foreground break-words">
          {iteration.service.decision.action === 'enhance' ? `Extends the service ${iteration.service.decision.service?.name ?? ''}.` : iteration.service.decision.action === 'new' ? `Builds a new service, ${iteration.service.decision.name ?? ''}.` : 'Changes no service.'}{' '}
          <span className="text-foreground-muted">{iteration.service.decision.actor_id === 'engine' ? 'The approved requirements need no backend.' : `Decided by ${iteration.service.decision.actor_id}, ${iteration.service.decision.followed_advice ? 'as the architect advised' : 'against the advice of the architect'}.`}{iteration.service.decision.reason && ` ${iteration.service.decision.reason}`}</span>
        </p>
      )}
      <p className={`${note} mt-auto`}>
        <span className="font-mono tabular-nums">{iteration.passes.used} of {iteration.passes.max}</span> implementation passes used.
        {s && <> Started with a spending limit of ${s.iteration_budget_usd.toFixed(2)}, {s.max_job_attempts} attempts at a failing phase, and approval {s.require_documents_viewed ? 'waits until each artifact has been read' : 'does not wait for reading'}.</>}
      </p>
    </section>
  );
}

export function DetailsView({ iteration, work, role, act, onAllArtifacts }: { iteration: Iteration; work: IterationWork | null; role: Role; act: Act; onAllArtifacts: () => void }) {
  return (
    <>
      {work ? <AgentActivity work={work} practice={iteration.mode !== 'live'} /> : <p className={note}>Loading what the agents did…</p>}
      <div className="grid grid-cols-1 lg:grid-cols-2 min-[1700px]:grid-cols-3 gap-lg *:min-w-0">
        {/* Cards beside each other are as tall as each other, so the rows line up whatever is in them. */}
        <Request iteration={iteration} />
        <Decisions iteration={iteration} />
        <Artifacts iteration={iteration} onAll={onAllArtifacts} />
        <Attempts work={work} />
        <TimeAndCost work={work} />
        <Spending iteration={iteration} work={work} role={role} act={act} />
        <Handoff iteration={iteration} role={role} act={act} />
      </div>
    </>
  );
}
