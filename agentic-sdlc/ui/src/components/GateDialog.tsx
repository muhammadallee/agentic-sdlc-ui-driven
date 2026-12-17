import { useState } from 'react';
import type { GateDecision, Iteration, Policy, Role } from '../types.ts';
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
  const [seen] = useState(() => ({ revision: iteration.revision, gate: iteration.gate }));
  const [mode, setMode] = useState<'review' | 'fix' | 'skip'>('review');
  const [comment, setComment] = useState('');
  const [target, setTarget] = useState('');
  const [rationale, setRationale] = useState('');
  const [risk, setRisk] = useState('');
  const [control, setControl] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!seen.gate) return null;
  const rules = policy.gates[seen.gate.id];
  const canDecide = role === 'owner' || role === 'approver';
  const targetPhase = target || rules.fix_targets.at(-1) || '';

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
      onDecide({ action: 'APPROVE' }, seen.revision);
    }
  }

  const footer = mode === 'review' ? (
    <>
      <div className="flex items-center gap-sm">
        <button type="button" className={button.danger} disabled={!canDecide} onClick={() => open('fix')}>Request fix</button>
        <button type="button" className={button.secondary} disabled={!canDecide || !rules.skippable} onClick={() => open('skip')}>Skip</button>
      </div>
      <button type="button" className={button.primary} disabled={!canDecide} onClick={submit}>Approve</button>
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
          <div className={`${sunken} flex flex-col gap-xs`}>
            <span className="font-label text-label text-foreground-muted">You are approving these files (simulated)</span>
            <ul className="flex flex-col gap-xs">
              {Object.entries(seen.gate.artifact_hashes).map(([path, hash]) => (
                <li key={path} className="font-mono text-mono text-foreground break-all">{path} <span className="text-foreground-muted">{hash.slice(0, 12)}</span></li>
              ))}
            </ul>
          </div>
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
