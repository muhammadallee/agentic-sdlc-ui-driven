import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { GateDecision, GateViews, Iteration, Policy, Role } from '../types.ts';
import { GateChanges } from './GateChanges.tsx';
import { GateDocuments } from './GateDocuments.tsx';
import { Modal } from './Modal.tsx';
import { button, field, phaseLabels, sunken } from './ui.ts';

interface Props {
  iteration: Iteration;
  policy: Policy;
  role: Role;
  onDecide: (decision: GateDecision, expectedRevision: number) => void;
  onClose: () => void;
}

export function GateDialog({ iteration, policy, role, onDecide, onClose }: Props) {
  // Frozen at open: a decision applies to what the person was looking at, or it is rejected as stale.
  const [seen] = useState(() => ({ revision: iteration.revision, gate: iteration.gate, impact: iteration.impact ?? null }));
  const [omit, setOmit] = useState<('specification' | 'architecture')[]>([]);
  const [mode, setMode] = useState<'review' | 'fix' | 'skip'>('review');
  const [comment, setComment] = useState('');
  const [target, setTarget] = useState('');
  const [rationale, setRationale] = useState('');
  const [risk, setRisk] = useState('');
  const [control, setControl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [views, setViews] = useState<GateViews | null>(null);
  useEffect(() => {
    let current = true;
    api.gateViews(iteration.id).then((v) => { if (current) setViews((now) => now ?? v); }, () => undefined);
    return () => { current = false; };
  }, [iteration.id]);

  if (!seen.gate) return null;
  const unread = views?.required ? views.documents.filter((d) => !d.viewed) : [];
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
      onDecide({ action: 'FIX', comment: comment.trim(), target_phase: targetPhase }, seen.revision);
    } else if (mode === 'skip') {
      if (!rationale.trim() || !risk.trim() || !control.trim()) return setError('Skipping needs a rationale, the risk and a compensating control.');
      onDecide({ action: 'SKIP', rationale: rationale.trim(), risk: risk.trim(), compensating_control: control.trim() }, seen.revision);
    } else {
      if (needsPlan && !comment.trim()) return setError('Name the approved Oracle migration or compatibility plan.');
      onDecide({ action: 'APPROVE', ...(needsPlan ? { comment: comment.trim() } : {}), ...(omit.length > 0 ? { omit } : {}) }, seen.revision);
    }
  }

  const footer = mode === 'review' ? (
    <>
      <div className="flex items-center gap-sm">
        <button type="button" className={button.danger} disabled={!canDecide} onClick={() => open('fix')}>Request fix</button>
        <button type="button" className={button.secondary} disabled={!canDecide || !rules.skippable} onClick={() => open('skip')}>Skip</button>
      </div>
      <button type="button" className={button.primary} disabled={!canDecide || unread.length > 0} aria-describedby={unread.length > 0 ? 'read-first' : undefined} onClick={submit}>Approve</button>
    </>
  ) : (
    <>
      <button type="button" className={button.secondary} onClick={() => open('review')}>Back</button>
      <button type="button" className={mode === 'fix' ? button.danger : button.primary} onClick={submit}>{mode === 'fix' ? 'Send fix request' : 'Confirm skip'}</button>
    </>
  );

  return (
    <Modal eyebrow={`${seen.gate.id} · ${iteration.id}`} title={`${rules.title} gate`} onClose={onClose} footer={footer}>
      {mode === 'review' && (
        <>
          <GateDocuments iteration={iteration} paths={Object.keys(seen.gate.artifact_hashes)} onViews={setViews} />
          {seen.gate.id === 'G5' && iteration.mode === 'live' && <GateChanges iteration={iteration} />}
          <details className={`${sunken} flex flex-col gap-xs`}>
            <summary className="font-label text-label text-foreground-muted cursor-pointer">You are approving these files{iteration.mode === 'live' ? '' : ' (simulated)'}: fingerprints</summary>
            <ul className="flex flex-col gap-xs mt-xs">
              {Object.entries(seen.gate.artifact_hashes).map(([path, hash]) => (
                <li key={path} className="font-mono text-mono text-foreground break-all">{path} <span className="text-foreground-muted">{hash.slice(0, 12)}</span></li>
              ))}
            </ul>
          </details>
          {assessment && (
            <fieldset className={`${sunken} flex flex-col gap-md`} disabled={!canDecide}>
              <legend className="font-label text-label text-foreground">Which stages does this fix need?</legend>
              {(['specification', 'architecture'] as const).map((stage) => (
                <label key={stage} className="flex items-start gap-sm">
                  <input type="checkbox" className="mt-xs" disabled={assessment[stage].affected} checked={omit.includes(stage)}
                    onChange={(e) => setOmit(e.target.checked ? [...omit, stage] : omit.filter((s) => s !== stage))} />
                  <span className="flex flex-col">
                    <span className="font-label text-label text-foreground">Leave out the {stage} stage{stage === 'architecture' ? ' and keep the approved architecture' : ''}</span>
                    <span className="font-body text-body-sm text-foreground-muted">{assessment[stage].affected ? 'Assessed as affected: ' : 'Assessed as not affected: '}{assessment[stage].rationale}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {needsPlan && (
            <label className="flex flex-col gap-xs font-label text-label text-foreground">
              This application does not use Oracle. Which approved migration or compatibility plan applies?
              <textarea className={field} rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
            </label>
          )}
          {unread.length > 0 && (
            <p id="read-first" className="font-body text-body-sm text-foreground-muted">
              This service asks for the documents to be read before approving. Read {unread.map((d) => d.path).join(', ')} before approving; opening the tab above is enough.
            </p>
          )}
          {!rules.skippable && <p className="font-body text-body-sm text-foreground-muted">{rules.skip_forbidden_reason}</p>}
          {!canDecide && <p className="font-body text-body-sm text-foreground-muted">Your role ({role}) can view this gate but not decide it.</p>}
        </>
      )}
      {mode === 'fix' && (
        <>
          <label className="flex flex-col gap-xs font-label text-label text-foreground">
            What needs to change
            <textarea className={field} rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
          <label className="flex flex-col gap-xs font-label text-label text-foreground">
            Send back to
            <select className={field} value={targetPhase} onChange={(e) => setTarget(e.target.value)}>
              {rules.fix_targets.map((p) => <option key={p} value={p}>{phaseLabels[p] ?? p}</option>)}
            </select>
          </label>
          <p className="font-body text-body-sm text-foreground-muted">Everything from that phase onward runs again, and its approvals are withdrawn.</p>
        </>
      )}
      {mode === 'skip' && (
        <>
          <label className="flex flex-col gap-xs font-label text-label text-foreground">Rationale
            <textarea className={field} rows={2} value={rationale} onChange={(e) => setRationale(e.target.value)} />
          </label>
          <label className="flex flex-col gap-xs font-label text-label text-foreground">Risk
            <textarea className={field} rows={2} value={risk} onChange={(e) => setRisk(e.target.value)} />
          </label>
          <label className="flex flex-col gap-xs font-label text-label text-foreground">Compensating control
            <textarea className={field} rows={2} value={control} onChange={(e) => setControl(e.target.value)} />
          </label>
        </>
      )}
      {error && <p role="alert" className="font-label text-label text-on-danger-muted">{error}</p>}
    </Modal>
  );
}
