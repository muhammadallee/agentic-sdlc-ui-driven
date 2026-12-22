import { useState } from 'react';
import { api } from '../api.ts';
import type { Iteration, Policy, Role } from '../types.ts';
import { Select } from './Select.tsx';
import { button, card, field, phaseLabels, sunken } from './ui.ts';

interface Props {
  iteration: Iteration;
  policy: Policy;
  role: Role;
  act: (fn: () => Promise<unknown>) => void;
}

/** Shown when guidelines that a person approved under have changed since. */
export function ReapprovalPanel({ iteration, policy, role, act }: Props) {
  const gates = iteration.reapproval?.gates ?? [];
  const first = gates[0];
  const [fixing, setFixing] = useState(false);
  const [comment, setComment] = useState('');
  const [target, setTarget] = useState('');
  if (!first) return null;
  const canDecide = role === 'owner' || role === 'approver';
  const targets = policy.gates[first.id].fix_targets;
  const targetPhase = target || targets.at(-1) || '';

  return (
    <section aria-labelledby="reapproval-heading" className={`${card} flex flex-col gap-md`}>
      <h2 id="reapproval-heading" className="font-h3 text-h3 text-foreground">Approval needs another look</h2>
      <p className="font-body text-body-sm text-foreground-muted">These guidelines changed after the work below was approved. Nothing else runs until you decide.</p>
      <ul className="flex flex-col gap-sm">
        {gates.map((gate) => (
          <li key={gate.id} className={`${sunken} flex flex-col gap-xs`}>
            <span className="font-label text-label text-foreground"><span className="font-mono">{gate.id}</span> {policy.gates[gate.id].title}</span>
            <ul className="font-mono text-mono text-foreground-muted">
              {gate.changed.map((path) => <li key={path}>{path}</li>)}
            </ul>
          </li>
        ))}
      </ul>
      {fixing ? (
        <form className="flex flex-col gap-md" onSubmit={(e) => {
          e.preventDefault();
          if (!comment.trim()) return;
          act(() => api.decide(iteration.id, first.id, { action: 'FIX', comment: comment.trim(), target_phase: targetPhase }, iteration.revision));
        }}>
          <label className="flex flex-col gap-xs font-label text-label text-foreground">What needs to change?
            <textarea className={field} rows={3} required value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
          <div className="flex flex-col gap-xs max-w-[420px]">
            <label htmlFor="reapproval-target" className="font-label text-label text-foreground">Go back to</label>
            <Select id="reapproval-target" value={targetPhase} onChange={setTarget} options={targets.map((p) => ({ value: p, label: phaseLabels[p] ?? p }))} />
          </div>
          <div className="flex flex-wrap gap-sm">
            <button type="submit" className={button.danger}>Send fix request</button>
            <button type="button" className={button.secondary} onClick={() => setFixing(false)}>Back</button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-sm">
          <button type="button" className={button.primary} disabled={!canDecide} onClick={() => act(() => api.control(iteration.id, 'reapprove', iteration.revision))}>Re-approve</button>
          <button type="button" className={button.secondary} disabled={!canDecide} onClick={() => setFixing(true)}>Request fix</button>
        </div>
      )}
    </section>
  );
}
