import { useState } from 'react';
import { ExistingTablesPanel } from './ExistingTables.tsx';
import { api } from '../api.ts';
import { save } from '../download.ts';
import { askedQuestions, isMoving } from '../flow.ts';
import { useWork } from '../useWork.ts';
import type { EngineEvent, Iteration, Policy, Role } from '../types.ts';
import { ArchitectureSelection } from './ArchitectureSelection.tsx';
import { ArtifactsView } from './ArtifactsView.tsx';
import { CodeView } from './CodeView.tsx';
import { DetailsView } from './DetailsView.tsx';
import { LiveFlow } from './LiveFlow.tsx';
import { ManualFixPanel } from './ManualFixPanel.tsx';
import { Menu } from './Menu.tsx';
import { PreparePanel } from './PreparePanel.tsx';
import { ReapprovalPanel } from './ReapprovalPanel.tsx';
import { ServiceDecisionPanel, ServiceUndecided } from './ServiceDecisionPanel.tsx';
import { StatusPill } from './StatusPill.tsx';
import type { IterationTab } from './TopBar.tsx';
import { flowLabels } from './WorkQueueSidebar.tsx';
import { button, card, field, page, sunken } from './ui.ts';

interface Props {
  view: IterationTab;
  onView: (view: IterationTab) => void;
  onCancel: () => void;
  workspaceName?: string;
  iteration: Iteration;
  iterations?: Iteration[];
  policy: Policy;
  events: EngineEvent[];
  role: Role;
  act: (fn: () => Promise<unknown>) => void;
  onReviewGate: (mode?: 'review' | 'fix') => void;
  onAnswerQuestion: (id: string) => void;
  onOpenSettings?: (section: 'gitlab' | 'oracle') => void;
}

const runnable = new Set(['RUNNING', 'WAITING_CLARIFICATION', 'WAITING_GATE', 'VERIFYING']);

function Controls({ iteration, role, act, onCancel }: Pick<Props, 'iteration' | 'role' | 'act' | 'onCancel'>) {
  const can = role === 'owner' || role === 'operator';
  const send = (action: 'start' | 'pause' | 'resume') => act(() => api.control(iteration.id, action, iteration.revision));
  const s = iteration.state;
  const over = s === 'COMPLETED' || s === 'CANCELED' || Boolean(iteration.handed_off_at);
  const exportPackage = () => act(async () => { const { name, content } = await api.downloadPackage(iteration.id); save(name, content); });
  return (
    <div className="flex flex-wrap gap-sm">
      {!over && s === 'READY' && <button type="button" className={button.primary} disabled={!can} onClick={() => send('start')}>{iteration.mode === 'live' ? 'Start paid analysis' : 'Start practice run'}</button>}
      {!over && s === 'PAUSED' && <button type="button" className={button.primary} disabled={!can} onClick={() => send('resume')}>Resume</button>}
      <Menu label="More actions" items={[
        ...(!over && runnable.has(s) ? [{ label: 'Pause', icon: 'pause', disabled: !can, onSelect: () => send('pause') }] : []),
        { label: 'Export package', icon: 'download', onSelect: exportPackage },
        ...(!over ? [{ label: 'Cancel iteration', icon: 'cancel', disabled: !can, danger: true, onSelect: onCancel }] : []),
      ]} />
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
      <div className="bg-accent-muted border border-accent/30 rounded-lg p-lg flex flex-wrap items-center justify-between gap-md">
        <p className="font-body text-body text-on-accent-muted">Review <span className="font-mono">{iteration.gate.id}</span> needs your decision. Read the artifacts and approve them, or ask for changes.</p>
        <button type="button" className={button.accent} onClick={() => onReviewGate()}>Review {iteration.gate.id}</button>
      </div>
    );
  }
  const questions = askedQuestions(iteration);
  if (questions.length > 0) {
    return (
      <div className={`${card} flex flex-col gap-md`}>
        <h2 className="font-h3 text-h3 text-foreground">Questions to answer</h2>
        <ul className="flex flex-col gap-sm">
          {questions.map((q) => (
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
  if (iteration.state === 'READY' && iteration.mode === 'live') {
    const limit = iteration.settings?.iteration_budget_usd;
    return (
      <p className={`${sunken} font-body text-body text-foreground`}>
        Starting lets the agents write the requirements, the design and the plan, which costs money.{limit === undefined ? '' : ` All work on this iteration stops at $${limit.toFixed(2)}.`} You decide at each review, and the build begins only after you approve the plan.
      </p>
    );
  }
  if (iteration.state === 'BLOCKED') {
    return <Blocked key={iteration.id} iteration={iteration} role={role} act={act} />;
  }
  return null;
}

const chips = {
  done: ['bg-success-muted text-on-success-muted', 'bg-success', 'Complete'],
  live: ['bg-primary-muted text-on-primary-muted', 'bg-primary animate-pulse', 'Working'],
} as const;

function Chip({ iteration }: { iteration: Iteration }) {
  // That a person is needed is said once, beside the button. The status keeps its colour.
  const kind = iteration.state === 'COMPLETED' ? 'done' : isMoving(iteration) ? 'live' : null;
  if (!kind) return null;
  const [tone, dot, text] = chips[kind];
  return <span className={`inline-flex items-center gap-xs font-label text-label px-sm py-xs rounded-full ${tone}`}><span className={`w-2 h-2 rounded-full ${dot}`} aria-hidden="true" />{text}</span>;
}

const pages: [IterationTab, string][] = [['details', 'Overview'], ['artifacts', 'Artifacts'], ['code', 'Code']];

export function IterationView(props: Props) {
  const { iteration, policy, events, view, role, act, onReviewGate, onAnswerQuestion } = props;
  const work = useWork(iteration);
  const openQuestion = askedQuestions(iteration).find((q) => !q.answer);
  const undecided = iteration.service && !iteration.service.decision && iteration.service.recommendation.action === 'unsure' && iteration.state !== 'CANCELED';
  // The longer panels stay on the visual flow, so that artifacts and code are not pushed down the page.
  const elsewhere = view === 'live-flow' ? null
    : iteration.state === 'MANUAL_FIX_REQUIRED' ? 'Verification still fails, and the code needs a person.'
      : iteration.state === 'REAPPROVAL_REQUIRED' ? 'Something that was approved has changed, and needs another look.'
        : iteration.state === 'WAITING_CLARIFICATION' && iteration.waiting_for === 'architecture_selection' ? 'The architecture is waiting to be chosen.'
          : iteration.state === 'WAITING_CLARIFICATION' && iteration.waiting_for === 'service_decision' ? 'Which service the work belongs in is waiting to be decided.'
          : iteration.state === 'WAITING_CLARIFICATION' && iteration.waiting_for === 'existing_tables' ? 'The existing tables wait to be read and approved.'
            : iteration.state === 'WAITING_CLARIFICATION' && iteration.waiting_for === 'build_setup' ? 'The plan is approved. The build waits to be prepared and started.' : null;
  return (
    <div className={page}>
      <header className="flex flex-wrap items-start justify-between gap-lg pb-lg border-b border-border">
        <div className="min-w-0">
          {props.workspaceName && (
            <p data-testid="workspace-name" className="flex items-center gap-xs font-body text-body text-foreground-muted mb-sm">
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">deployed_code</span>Workspace <strong className="font-semibold text-foreground break-words min-w-0">{props.workspaceName}</strong>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-sm">
            <span className="inline-flex flex-wrap items-center gap-sm bg-surface border border-border rounded-md px-md py-xs">
              <span className="font-mono text-mono font-bold tabular-nums">{iteration.id}</span>
              <span className="font-label text-label text-foreground-muted">{flowLabels[iteration.flow]}</span>
              <StatusPill state={iteration.state} />
            </span>
            <Chip iteration={iteration} />
            {iteration.scope && iteration.scope.builds !== 'both' && <span title={iteration.scope.reason} className="font-label text-label text-foreground-muted border border-border rounded-full px-sm py-xs">{iteration.scope.builds === 'backend' ? 'Backend only' : 'Frontend only'}</span>}
            {iteration.mode === 'live' ? <span className="font-label text-label text-on-primary-muted bg-primary-muted rounded-full px-sm py-xs">Live run</span> : <span className="font-label text-label text-foreground-muted border border-border rounded-full px-sm py-xs">Practice run</span>}
            {iteration.state === 'PAUSED' && iteration.previous_state && <span className="font-label text-label text-foreground-muted">before the pause: {iteration.previous_state.replaceAll('_', ' ').toLowerCase()}</span>}
          </div>
          <h1 className="font-display text-display text-foreground text-balance break-words mt-sm">{iteration.title}</h1>
        </div>
        <Controls iteration={iteration} role={role} act={act} onCancel={props.onCancel} />
      </header>

      {iteration.handed_off_at ? (
        <div role="status" data-testid="handed-off" className="bg-warning-muted text-on-warning-muted rounded-lg p-lg font-body text-body">
          This iteration was handed off to another computer on {new Date(iteration.handed_off_at).toLocaleString()}. It will not change here unless you import its package back.
        </div>
      ) : (
        <>
          {view !== 'live-flow' && <NeedsYou {...props} />}
          {elsewhere && (
            <div className="bg-accent-muted border border-accent/30 rounded-lg p-lg flex flex-wrap items-center justify-between gap-md">
              <p className="font-body text-body text-on-accent-muted">{elsewhere}</p>
              <button type="button" className={button.accent} onClick={() => props.onView('live-flow')}>See what to do</button>
            </div>
          )}
        </>
      )}

      {view !== 'live-flow' && (
        <nav aria-label="Details" className="flex gap-xs border-b border-border -mb-sm">
          {pages.map(([id, label]) => (
            <button key={id} type="button" aria-current={view === id ? 'page' : undefined} onClick={() => props.onView(id)}
              className={`font-label text-label px-md py-sm -mb-px border-b-2 cursor-pointer ${view === id ? 'border-primary text-foreground font-semibold' : 'border-transparent text-foreground-muted hover:text-foreground'}`}>{label}</button>
          ))}
        </nav>
      )}
      {view === 'live-flow' && (
        <LiveFlow iteration={iteration} work={work} events={events} onReviewGate={() => onReviewGate()} onAnswer={() => { if (openQuestion) onAnswerQuestion(openQuestion.id); }}>
          {!iteration.handed_off_at && (
        <>
          <NeedsYou {...props} />
          {iteration.state === 'MANUAL_FIX_REQUIRED' && <ManualFixPanel iteration={iteration} role={role} act={act} />}
          {iteration.state === 'REAPPROVAL_REQUIRED' && <ReapprovalPanel iteration={iteration} policy={policy} role={role} act={act} />}
          {iteration.state === 'WAITING_CLARIFICATION' && iteration.waiting_for === 'service_decision' && iteration.service && (
            <ServiceDecisionPanel key={iteration.service.earlier ? 'again' : 'first'} iteration={iteration} service={iteration.service} iterations={props.iterations ?? []} role={role}
              onDecide={(decision, revision) => act(() => api.decideService(iteration.id, decision, revision))} />
          )}
          {undecided && iteration.service && <ServiceUndecided fit={iteration.service.recommendation} />}
          {iteration.state === 'WAITING_CLARIFICATION' && iteration.waiting_for === 'architecture_selection' && iteration.architecture && (
            <ArchitectureSelection storesNothing={iteration.scope?.data?.need === 'none'} recommendation={iteration.architecture.recommendation} revision={iteration.revision} role={role}
              onSelect={(selection, revision) => act(() => api.select(iteration.id, selection, revision))} />
          )}
          {iteration.state === 'WAITING_CLARIFICATION' && iteration.waiting_for === 'existing_tables' && (
            <ExistingTablesPanel iteration={iteration} workspaceName={props.workspaceName ?? ''} role={role} act={act} onOpenSettings={props.onOpenSettings ?? (() => undefined)} />
          )}
          {iteration.state === 'WAITING_CLARIFICATION' && iteration.waiting_for === 'build_setup' && (
            <PreparePanel iteration={iteration} iterations={props.iterations ?? []} workspaceName={props.workspaceName ?? ''} work={work} role={role} act={act} onOpenSettings={props.onOpenSettings ?? (() => undefined)} />
          )}
        </>
          )}
        </LiveFlow>
      )}
      {view === 'details' && <DetailsView iteration={iteration} work={work} role={role} act={act} onAllArtifacts={() => props.onView('artifacts')} />}
      {view === 'artifacts' && <ArtifactsView iteration={iteration} role={role} onReview={onReviewGate} />}
      {view === 'code' && <CodeView iteration={iteration} />}
    </div>
  );
}
