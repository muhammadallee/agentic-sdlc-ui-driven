import { useState } from 'react';
import { api } from '../api.ts';
import type { EngineEvent, Iteration, PhaseName, PhaseStatus, Policy, Role } from '../types.ts';
import { ArchitectureSelection } from './ArchitectureSelection.tsx';
import { ArtifactExplorer } from './ArtifactExplorer.tsx';
import { ManualFixPanel } from './ManualFixPanel.tsx';
import { ReapprovalPanel } from './ReapprovalPanel.tsx';
import { OracleReadinessPanel } from './OracleReadinessPanel.tsx';
import { StatusPill } from './StatusPill.tsx';
import { WorkPanel } from './WorkPanel.tsx';
import { button, card, field, phaseLabels, sunken } from './ui.ts';

const phaseOrder: PhaseName[] = ['requirements', 'specify', 'clarify_apply', 'architecture_assess', 'architecture_design', 'planning', 'implementation', 'verification', 'merge'];
const gateStatus = { APPROVED: 'approved', SKIPPED: 'skipped', NOT_APPLICABLE: 'not needed' };
const nodeStyles: Record<PhaseStatus, string> = {
  PENDING: 'bg-surface border-border text-foreground-muted',
  RUNNING: 'bg-primary-muted border-primary text-on-primary-muted animate-blue-pulse',
  SUCCEEDED: 'bg-success-muted border-success text-on-success-muted',
  FAILED: 'bg-danger-muted border-danger text-on-danger-muted',
  BLOCKED: 'bg-danger-muted border-danger text-on-danger-muted',
  SKIPPED: 'bg-surface-sunken border-border text-foreground-muted',
  STALE: 'bg-warning-muted border-warning text-on-warning-muted',
};

interface Props {
  view: 'live-flow' | 'details' | 'work';
  iteration: Iteration;
  policy: Policy;
  events: EngineEvent[];
  role: Role;
  act: (fn: () => Promise<unknown>) => void;
  onReviewGate: () => void;
  onAnswerQuestion: (id: string) => void;
}

const runnable = new Set(['RUNNING', 'WAITING_CLARIFICATION', 'WAITING_GATE', 'VERIFYING']);

function Controls({ iteration, role, act }: Pick<Props, 'iteration' | 'role' | 'act'>) {
  const can = role === 'owner' || role === 'operator';
  const send = (action: 'start' | 'pause' | 'resume' | 'cancel') => act(() => api.control(iteration.id, action, iteration.revision));
  const s = iteration.state;
  if (s === 'COMPLETED' || s === 'CANCELED') return null;
  return (
    <div className="flex flex-wrap gap-sm">
      {s === 'READY' && <button type="button" className={button.primary} disabled={!can} onClick={() => send('start')}>Start</button>}
      {runnable.has(s) && <button type="button" className={button.secondary} disabled={!can} onClick={() => send('pause')}>Pause</button>}
      {s === 'PAUSED' && <button type="button" className={button.primary} disabled={!can} onClick={() => send('resume')}>Resume</button>}
      <button type="button" className={button.secondary} disabled={!can} onClick={() => send('cancel')}>Cancel iteration</button>
    </div>
  );
}

function Blocked({ iteration, role, act }: Pick<Props, 'iteration' | 'role' | 'act'>) {
  const [answer, setAnswer] = useState('');
  const can = role === 'owner' || role === 'operator';
  return (
    <div className={`${card} flex flex-col gap-md`}>
      <div role="status" className="bg-danger-muted text-on-danger-muted rounded-md p-md font-body text-body whitespace-pre-wrap break-words">Blocked: {iteration.blocker}</div>
      <div className="flex flex-col gap-xs">
        <label htmlFor="blocker-answer" className="font-label text-label text-foreground">Your answer (optional)</label>
        <p id="blocker-answer-help" className="font-body text-body-sm text-foreground-muted">If it asks you to decide something, write the decision here. The agents get it when the work continues. Leave it empty if you fixed the cause some other way.</p>
        <textarea id="blocker-answer" aria-describedby="blocker-answer-help" className={field} rows={3} maxLength={4000} disabled={!can} value={answer} onChange={(e) => setAnswer(e.target.value)} />
      </div>
      <div>
        <button type="button" className={button.primary} disabled={!can} onClick={() => act(() => api.control(iteration.id, 'unblock', iteration.revision, answer.trim() || undefined))}>Blocker resolved, continue</button>
      </div>
    </div>
  );
}

function NeedsYou({ iteration, role, act, onReviewGate, onAnswerQuestion }: Pick<Props, 'iteration' | 'role' | 'act' | 'onReviewGate' | 'onAnswerQuestion'>) {
  if (iteration.state === 'WAITING_GATE' && iteration.gate) {
    return (
      <div className={`${card} flex flex-wrap items-center justify-between gap-md`}>
        <p className="font-body text-body text-foreground">Gate <span className="font-mono">{iteration.gate.id}</span> is waiting for a decision.</p>
        <button type="button" className={button.primary} onClick={onReviewGate}>Review {iteration.gate.id}</button>
      </div>
    );
  }
  if (iteration.state === 'WAITING_CLARIFICATION' && iteration.waiting_for === 'questions' && iteration.questions) {
    return (
      <div className={`${card} flex flex-col gap-md`}>
        <h2 className="font-h3 text-h3 text-foreground">Questions to answer</h2>
        <ul className="flex flex-col gap-sm">
          {iteration.questions.items.map((q) => (
            <li key={q.id} className={`${sunken} flex flex-wrap items-center justify-between gap-sm`}>
              <span className="font-body text-body-sm text-foreground">{q.question}</span>
              {q.answer
                ? <span className="font-label text-label text-on-success-muted">Answered: {q.answer.text}</span>
                : <button type="button" className={button.secondary} onClick={() => onAnswerQuestion(q.id)}>Answer {q.id}</button>}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (iteration.state === 'BLOCKED') {
    return <Blocked key={iteration.id} iteration={iteration} role={role} act={act} />;
  }
  return null;
}

function LiveFlow({ iteration, events }: { iteration: Iteration; events: EngineEvent[] }) {
  const mine = events.filter((e) => e.iteration_id === iteration.id);
  return (
    <>
      <section aria-labelledby="pipeline-heading" className={card}>
        <h2 id="pipeline-heading" className="font-h3 text-h3 text-foreground mb-md">Pipeline</h2>
        <ol className="grid grid-cols-1 sm:grid-cols-3 gap-md">
          {(iteration.flow === 'brownfield' ? ['discovery' as const, ...phaseOrder] : phaseOrder).map((p, i) => (
            <li key={p} className={`rounded-md border p-md flex flex-col gap-xs ${nodeStyles[iteration.phases[p].status]}`}>
              <span className="font-mono text-mono tabular-nums">{String(i + 1).padStart(2, '0')}</span>
              <span className="font-label text-label">{phaseLabels[p]}</span>
              <span className="font-label text-label">{iteration.phases[p].status}</span>
              {iteration.phases[p].error && <span className="font-body text-body-sm">{iteration.phases[p].error}</span>}
            </li>
          ))}
        </ol>
      </section>
      <section aria-labelledby="events-heading" className={card}>
        <h2 id="events-heading" className="font-h3 text-h3 text-foreground mb-md">Events</h2>
        {mine.length === 0 ? (
          <p className="font-body text-body-sm text-foreground-muted">No events yet.</p>
        ) : (
          <ol className="flex flex-col gap-xs max-h-[320px] overflow-y-auto" tabIndex={0} aria-label="Event log">
            {[...mine].reverse().map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline gap-sm font-mono text-mono">
                <time className="text-foreground-muted tabular-nums" dateTime={e.occurred_at}>{new Date(e.occurred_at).toLocaleTimeString()}</time>
                <span className="text-foreground">{e.type}</span>
                {typeof e.data.phase === 'string' && <span className="text-foreground-muted">{e.data.phase}</span>}
                <span className="text-foreground-muted">by {e.actor.id}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}

function Details({ iteration, role }: { iteration: Iteration; role: Role }) {
  const gates = Object.entries(iteration.gates);
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-lg">
      <section className={`${card} flex flex-col gap-sm`}>
        <h2 className="font-h3 text-h3 text-foreground">Requirements</h2>
        <p className="font-body text-body-sm text-foreground whitespace-pre-wrap">{iteration.requirements}</p>
      </section>
      <section className={`${card} flex flex-col gap-sm`}>
        <h2 className="font-h3 text-h3 text-foreground">Gate decisions</h2>
        {gates.length === 0 ? (
          <p className="font-body text-body-sm text-foreground-muted">No gates have been decided yet.</p>
        ) : (
          <ul className="flex flex-col gap-sm">
            {gates.map(([gate, g]) => (
              <li key={gate} className={`${sunken} font-body text-body-sm`}>
                <span className="font-mono">{gate}</span> {gateStatus[g.status]}, {g.status === 'NOT_APPLICABLE' ? 'confirmed by' : 'by'} {g.actor_id} on {new Date(g.timestamp).toLocaleString()}
                {g.status === 'NOT_APPLICABLE' && g.rationale && <span className="block text-foreground-muted">{g.rationale}</span>}
              </li>
            ))}
          </ul>
        )}
        {iteration.inherited_architecture && (
          <p className="font-body text-body-sm text-foreground">Keeps the architecture approved in <span className="font-mono">{iteration.inherited_architecture.iteration_id}</span>. This fix does not change it.</p>
        )}
      </section>
      <section className={`${card} flex flex-col gap-sm`}>
        <h2 className="font-h3 text-h3 text-foreground">Implementation passes</h2>
        <p className="font-body text-body-sm text-foreground"><span className="font-mono tabular-nums">{iteration.passes.used} of {iteration.passes.max}</span> used</p>
        {iteration.settings && (
          <p className="font-body text-body-sm text-foreground-muted">
            Started with a spending limit of ${iteration.settings.iteration_budget_usd.toFixed(2)}, {iteration.settings.max_job_attempts} attempts at a failing phase, and approval {iteration.settings.require_documents_viewed ? 'waits until each document has been read' : 'does not wait for reading'}.
          </p>
        )}
      </section>
      <OracleReadinessPanel workspaceId={iteration.workspace_id} role={role} />
      <ArtifactExplorer iteration={iteration} />
    </div>
  );
}

export function IterationView(props: Props) {
  const { iteration, policy, events, view, role, act } = props;
  return (
    <div className="max-w-[1100px] mx-auto w-full p-xl flex flex-col gap-lg">
      <div className="flex flex-wrap items-start justify-between gap-md">
        <div>
          <div className="flex items-center gap-sm">
            <span className="font-mono text-mono text-foreground-muted">{iteration.id}</span>
            <StatusPill state={iteration.state} />
            {iteration.mode === 'live' && <span className="font-label text-label text-on-primary-muted bg-primary-muted rounded-full px-sm py-xs">Live run</span>}
            {iteration.state === 'PAUSED' && iteration.previous_state && <span className="font-label text-label text-foreground-muted">was {iteration.previous_state.replaceAll('_', ' ')}</span>}
          </div>
          <h1 className="font-h1 text-h1 text-foreground mt-xs">{iteration.title}</h1>
        </div>
        {!iteration.handed_off_at && <Controls iteration={iteration} role={role} act={act} />}
      </div>

      {iteration.handed_off_at ? (
        <div role="status" data-testid="handed-off" className="bg-warning-muted text-on-warning-muted rounded-lg p-lg font-body text-body">
          This iteration was handed off to another computer on {new Date(iteration.handed_off_at).toLocaleString()}. It will not change here unless you import a handoff back.
        </div>
      ) : (
        <>
          <NeedsYou {...props} />
          {iteration.state === 'MANUAL_FIX_REQUIRED' && <ManualFixPanel iteration={iteration} role={role} act={act} />}
          {iteration.state === 'REAPPROVAL_REQUIRED' && <ReapprovalPanel iteration={iteration} policy={policy} role={role} act={act} />}
        </>
      )}

      {!iteration.handed_off_at && iteration.state === 'WAITING_CLARIFICATION' && iteration.waiting_for === 'architecture_selection' && iteration.architecture && (
        <ArchitectureSelection recommendation={iteration.architecture.recommendation} revision={iteration.revision} role={role}
          onSelect={(selection, revision) => act(() => api.select(iteration.id, selection, revision))} />
      )}

      {view === 'work' ? <WorkPanel iteration={iteration} role={role} act={act} /> : view === 'live-flow' ? <LiveFlow iteration={iteration} events={events} /> : <Details iteration={iteration} role={role} />}
    </div>
  );
}
