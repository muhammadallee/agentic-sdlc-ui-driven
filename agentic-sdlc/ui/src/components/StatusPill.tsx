import type { IterationState } from '../types.ts';

const human = 'bg-accent-muted text-on-accent-muted';
const working = 'bg-primary-muted text-on-primary-muted';
const done = 'bg-success-muted text-on-success-muted';
const held = 'bg-warning-muted text-on-warning-muted';
const idle = 'bg-surface-sunken text-foreground-muted border border-border';
const styles: Record<IterationState, string> = {
  WAITING_GATE: human, WAITING_CLARIFICATION: human, REAPPROVAL_REQUIRED: human, MANUAL_FIX_REQUIRED: human,
  PROVISIONING: working, RUNNING: working, VERIFYING: working, MR_OPEN: working, MERGING: working,
  MERGED: done, COMPLETED: done,
  FIX_REQUESTED: held, PAUSED: held,
  BLOCKED: 'bg-danger-muted text-on-danger-muted',
  DRAFT: idle, READY: idle, CANCELED: idle,
};

export function StatusPill({ state }: { state: IterationState }) {
  return <span data-testid="state-pill" className={`${styles[state]} font-label text-label px-sm py-xs rounded-full whitespace-nowrap`}>{state.replaceAll('_', ' ')}</span>;
}
