import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { GateDecision, GateViews, Iteration, Policy, Role } from '../types.ts';
import { GateChanges } from './GateChanges.tsx';
import { TableApprovals } from './ExistingTables.tsx';
import { GateDocuments } from './GateDocuments.tsx';
import { Modal } from './Modal.tsx';
import { NeedsFields, NeedsReview, needsOf, sameNeeds, type Needs } from './NeedsReview.tsx';
import { PagePreview } from './PagePreview.tsx';
import { openResults, RequirementResults, useResults } from './RequirementResults.tsx';
import { ServiceReview, type ServiceAnswer } from './ServiceDecisionPanel.tsx';
import { Select } from './Select.tsx';
import { button, field, note, phaseLabels, sunken } from './ui.ts';

interface Props {
  iteration: Iteration;
  policy: Policy;
  role: Role;
  /** To say who else is working on the same service. */
  iterations?: Iteration[];
  /** Where it opens: at the artifacts, or straight at the fix request beside them. */
  start?: 'review' | 'fix';
  onDecide: (decision: GateDecision, expectedRevision: number) => void;
  onClose: () => void;
}

export function GateDialog({ iteration, policy, role, iterations = [], start = 'review', onDecide, onClose }: Props) {
  // Frozen at open: a decision applies to what the person was looking at, or it is rejected as stale.
  const [seen] = useState(() => ({ gate: iteration.gate, impact: iteration.impact ?? null, service: iteration.gate?.id === 'G1' && iteration.phases.service_check?.status === 'SUCCEEDED' ? iteration.service ?? null : null }));
  /** Moves on only with what this person changes here. */
  const [revision, setRevision] = useState(iteration.revision);
  const last = seen.gate?.id === 'G5';
  const { results, failure: resultsFailure, reload } = useResults(iteration.id, last);
  const [answer, setAnswer] = useState<ServiceAnswer>(null);
  const [omit, setOmit] = useState<('specification' | 'architecture')[]>([]);
  const [mode, setMode] = useState<'review' | 'fix' | 'skip'>(start);
  const [scope] = useState(iteration.scope ?? null);
  /** A later stage found that the requirements cannot be right. This gate can then only send the work back. */
  const [correction] = useState(iteration.correction && iteration.correction.gate === iteration.gate?.id ? iteration.correction : null);
  const [comment, setComment] = useState(correction?.comment ?? '');
  const [target, setTarget] = useState<string>(correction?.target_phase ?? '');
  const [needs, setNeeds] = useState<Needs | null>(correction && scope ? { ...needsOf(scope), data: 'new' } : null);
  /** Tables that were there before and would change. Each is approved by its name. */
  const [changing] = useState(() => {
    const at = iteration.table_changes?.phase === 'planning' ? 'G4' : 'G3';
    return iteration.gate?.id === at ? [...new Set((iteration.table_changes?.changes ?? []).map((c) => c.table))] : [];
  });
  const [tables, setTables] = useState<string[]>([]);
  const unapproved = changing.filter((t) => !tables.includes(t));
  const [rationale, setRationale] = useState('');
  const [risk, setRisk] = useState('');
  const [control, setControl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [views, setViews] = useState<GateViews | null>(null);
  const [checking, setChecking] = useState<{ failure: string | null; tries: number }>({ failure: null, tries: 0 });
  /** Answers can arrive in another order than they were asked for. What was read stays read, for the gate that was opened. */
  const receive = (next: GateViews) => {
    if (next.gate !== seen.gate?.id) return setChecking((now) => ({ ...now, failure: 'another review is waiting by now' }));
    setChecking((now) => ({ ...now, failure: null }));
    setViews((now) => ({ ...next, documents: next.documents.map((d) => ({ ...d, viewed: d.viewed || Boolean(now?.documents.some((old) => old.path === d.path && old.viewed)) })) }));
  };
  /** What approving the plan leads to. Null until it is known, or when it cannot be found out. */
  const [ready, setReady] = useState<boolean | null>(null);
  const startsBuild = iteration.mode === 'live' && seen.gate?.id === 'G4';
  useEffect(() => {
    if (!startsBuild) return;
    let current = true;
    api.setup(iteration.id).then((rows) => { if (current) setReady(rows.every((r) => r.ok)); }, () => undefined);
    return () => { current = false; };
  }, [iteration.id, startsBuild]);
  useEffect(() => {
    let current = true;
    api.gateViews(iteration.id).then(
      (v) => { if (current) receive(v); },
      (e: Error) => { if (current) setChecking((now) => ({ ...now, failure: e.message })); },
    );
    return () => { current = false; };
  }, [iteration.id, checking.tries]);

  if (!seen.gate) return null;
  const unread = views?.required ? views.documents.filter((d) => !d.viewed) : [];
  /** Until it is known whether something has to be read first. If that cannot be found out, the service still decides. */
  const unknown = !views && !checking.failure;
  const rules = policy.gates[seen.gate.id];
  const canDecide = role === 'owner' || role === 'approver';
  const targetPhase = target || rules.fix_targets.at(-1) || '';
  const needsPlan = seen.gate.id === 'G0' && iteration.baseline?.database === 'other';
  const assessment = seen.gate.id === 'G1' && iteration.flow === 'defect_fix' ? seen.impact : null;

  function open(next: typeof mode) {
    setError(null);
    setMode(next);
  }
  function submit() {
    if (mode === 'fix') {
      if (!comment.trim()) return setError('Add a comment describing what needs to change.');
      onDecide({ action: 'FIX', comment: comment.trim(), target_phase: targetPhase, ...(needs && scope && targetPhase === 'requirements' && !sameNeeds(needs, needsOf(scope)) ? { needs } : {}) }, revision);
    } else if (mode === 'skip') {
      if (!rationale.trim() || !risk.trim() || !control.trim()) return setError('Skipping needs a rationale, the risk and a compensating control.');
      onDecide({ action: 'SKIP', rationale: rationale.trim(), risk: risk.trim(), compensating_control: control.trim() }, revision);
    } else {
      if (needsPlan && !comment.trim()) return setError('Name the approved Oracle migration or compatibility plan.');
      if (answer && 'missing' in answer) return setError(answer.missing);
      onDecide({ action: 'APPROVE', ...(answer ? { service: answer.decision } : {}), ...(needsPlan ? { comment: comment.trim() } : {}), ...(omit.length > 0 ? { omit } : {}), ...(changing.length > 0 ? { tables } : {}) }, revision);
    }
  }

  const typed = comment.trim() !== (correction?.comment ?? '').trim() || [rationale, risk, control].some((t) => t.trim() !== '') || omit.length > 0 || tables.length > 0 || answer !== null;
  const footer = mode === 'review' ? (
    <>
      <div className="flex items-center gap-sm">
        <button type="button" className={button.danger} disabled={!canDecide} onClick={() => open('fix')}>Request fix</button>
        <button type="button" className={button.secondary} disabled={!canDecide || !rules.skippable || changing.length > 0} onClick={() => open('skip')}>Skip</button>
      </div>
      <button type="button" className={button.primary} disabled={!canDecide || unknown || unread.length > 0 || correction !== null || unapproved.length > 0} aria-describedby={unread.length > 0 ? 'read-first' : unapproved.length > 0 ? 'tables-first' : undefined} onClick={submit}>
        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">check</span>{!startsBuild ? 'Approve' : ready === null ? 'Approve plan' : ready ? 'Approve plan and start build' : 'Approve plan and prepare'}
      </button>
    </>
  ) : (
    <>
      <button type="button" className={button.secondary} onClick={() => open('review')}>Back</button>
      <button type="button" className={mode === 'fix' ? button.danger : button.primary} onClick={submit}>{mode === 'fix' ? 'Send fix request' : 'Confirm skip'}</button>
    </>
  );
  const area = (label: string, value: string, set: (v: string) => void, rows = 3) => (
    <label className="flex flex-col gap-xs font-label text-label text-foreground">{label}
      <textarea className={field} rows={rows} value={value} onChange={(e) => set(e.target.value)} />
    </label>
  );

  return (
    <Modal size="wide" error={error} dirty={typed} eyebrow={`${seen.gate.id} · ${iteration.id}`} title={`${rules.title} review`} onClose={onClose} footer={footer}>
      <div className="h-full overflow-y-auto lg:overflow-hidden lg:grid lg:grid-cols-[minmax(0,1fr)_360px] min-[1700px]:grid-cols-[minmax(0,1fr)_440px]">
        <div className="lg:overflow-y-auto px-lg sm:px-xl py-lg flex flex-col gap-lg min-w-0" tabIndex={0} role="group" aria-label="What you are deciding on">
          {last && iteration.mode === 'live' && <PagePreview iterationId={iteration.id} />}
          {last && <RequirementResults results={results} failure={resultsFailure} canDecide={canDecide} onSet={(result) => api.setResult(iteration.id, result, revision).then((done) => { setRevision(done.revision); return reload(); })} />}
          <GateDocuments iteration={{ ...iteration, gate: seen.gate }} paths={Object.keys(seen.gate.artifact_hashes)} read={(views?.documents ?? []).filter((d) => d.viewed).map((d) => d.path)} onViews={receive} />
          {seen.gate.id === 'G5' && <GateChanges iteration={iteration} />}
        </div>
        <div className="lg:overflow-y-auto border-t lg:border-t-0 lg:border-l border-border bg-surface-sunken/40 px-lg sm:px-xl py-lg flex flex-col gap-md min-w-0">
          {mode === 'review' && (
            <>
              <h3 className="font-h3 text-h3 text-foreground">Your decision</h3>
              <p className={note}>{startsBuild && ready ? 'Everything the build needs is in place, so it begins when you approve.' : startsBuild && ready === false ? 'Something the build needs is still missing. After you approve you see what, and the build starts when you say so.' : last && iteration.mode === 'live' ? `Approving opens the merge requests. A person then merges them on GitLab. ${openResults(results)}` : 'Approve to let the work continue.'} Request a fix to send it back with your comment.</p>
              {correction && (
                <div className="bg-warning-muted text-on-warning-muted rounded-md p-md flex flex-col items-start gap-sm">
                  <p className="font-body text-body-sm break-words">The approved requirements store no data, and this design needs some: {correction.comment} Send it back to the requirements. The correction is filled in for you.</p>
                  <button type="button" className={button.secondary} disabled={!canDecide} onClick={() => open('fix')}>Go back to the requirements</button>
                </div>
              )}
              {changing.length > 0 && <TableApprovals iteration={iteration} approved={tables} canDecide={canDecide} onChange={setTables} />}
              {seen.gate.id === 'G1' && scope && <NeedsReview scope={scope} canDecide={canDecide} onChange={() => { setTarget('requirements'); setNeeds(needsOf(scope)); open('fix'); }} />}
              {seen.service && <ServiceReview iteration={iteration} service={seen.service} iterations={iterations} canDecide={canDecide} onAnswer={(next) => { setAnswer(next); setError(null); }} />}
              {assessment && (
                <fieldset className={`${sunken} flex flex-col gap-md`} disabled={!canDecide}>
                  <legend className="font-label text-label text-foreground">Which stages does this fix need?</legend>
                  {(['specification', 'architecture'] as const).map((stage) => (
                    <label key={stage} className="flex items-start gap-sm">
                      <input type="checkbox" className="mt-xs" disabled={assessment[stage].affected} checked={omit.includes(stage)}
                        onChange={(e) => setOmit(e.target.checked ? [...omit, stage] : omit.filter((s) => s !== stage))} />
                      <span className="flex flex-col">
                        <span className="font-label text-label text-foreground">Leave out the {stage} stage{stage === 'architecture' ? ' and keep the approved architecture' : ''}</span>
                        <span className={note}>{assessment[stage].affected ? 'Assessed as affected: ' : 'Assessed as not affected: '}{assessment[stage].rationale}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}
              {needsPlan && area('This application does not use Oracle. Which approved migration or compatibility plan applies?', comment, setComment, 2)}
              {unread.length > 0 && <p id="read-first" className={note}>This service asks for the artifacts to be read before approving. Read {unread.map((d) => d.path).join(', ')} before approving; opening its tab is enough.</p>}
              {!views && checking.failure && (
                <div className={`${sunken} flex flex-col items-start gap-sm`}>
                  <p role="alert" className="font-body text-body-sm text-foreground">It could not be checked whether something has to be read first: {checking.failure}. If so, the approval will be refused.</p>
                  <button type="button" className={button.secondary} onClick={() => setChecking({ failure: null, tries: checking.tries + 1 })}>Check again</button>
                </div>
              )}
              {!rules.skippable && <p className={note}>{rules.skip_forbidden_reason}</p>}
              {!canDecide && <p className={note}>Your role ({role}) can read this review but not decide it.</p>}
              <details className={sunken}>
                <summary className="font-label text-label text-foreground-muted cursor-pointer">Your approval is for these file versions</summary>
                <p className={`${note} mt-sm`}>If one of them changes later, the work does not go on without you.</p>
                <ul className="flex flex-col gap-xs mt-sm">
                  {Object.entries(seen.gate.artifact_hashes).map(([path, hash]) => <li key={path} className="font-mono text-mono text-foreground break-all">{path} <span className="text-foreground-muted">{hash.slice(0, 12)}</span></li>)}
                </ul>
              </details>
            </>
          )}
          {mode === 'fix' && (
            <>
              <h3 className="font-h3 text-h3 text-foreground">Request a fix</h3>
              {area('What needs to change', comment, setComment, 8)}
              <div className="flex flex-col gap-xs">
                <label htmlFor="fix-target" className="font-label text-label text-foreground">Send back to</label>
                <Select id="fix-target" value={targetPhase} onChange={setTarget} options={rules.fix_targets.map((p) => ({ value: p, label: phaseLabels[p] ?? p }))} />
              </div>
              {scope && targetPhase === 'requirements' && <NeedsFields needs={needs ?? needsOf(scope)} onChange={setNeeds} />}
              <p className={note}>Everything from that phase onward runs again, and its approvals are withdrawn.</p>
            </>
          )}
          {mode === 'skip' && (
            <>
              <h3 className="font-h3 text-h3 text-foreground">Skip this review</h3>
              {area('Rationale', rationale, setRationale)}
              {area('Risk', risk, setRisk)}
              {area('Compensating control', control, setControl)}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
