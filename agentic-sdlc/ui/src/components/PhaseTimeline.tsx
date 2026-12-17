import { Check, Pause, RefreshCw } from 'lucide-react';
import type { GateId, Iteration, PhaseName } from '../types.ts';

const steps: { label: string; gate?: GateId; phases: PhaseName[] }[] = [
  { label: 'Intake', phases: [] },
  { label: 'Reqs', gate: 'G1', phases: ['requirements'] },
  { label: 'Spec', gate: 'G2', phases: ['specify', 'clarify_apply'] },
  { label: 'Arch', gate: 'G3', phases: ['architecture_assess', 'architecture_design'] },
  { label: 'Plan', gate: 'G4', phases: ['planning'] },
  { label: 'Build', gate: 'G5', phases: ['implementation', 'verification'] },
  { label: 'Release', phases: ['merge'] },
];

export function PhaseTimeline({ iteration }: { iteration: Iteration }) {
  const shown = iteration.flow === 'brownfield'
    ? [...steps.slice(0, 1), { label: 'Baseline', gate: 'G0' as const, phases: ['discovery' as const] }, ...steps.slice(1)]
    : steps;
  const done = shown.map((s) => (s.gate ? Boolean(iteration.gates[s.gate]) : s.phases.every((p) => iteration.phases[p].status === 'SUCCEEDED')));
  const current = done.indexOf(false);
  const working = iteration.state === 'RUNNING' || iteration.state === 'VERIFYING' || iteration.state === 'FIX_REQUESTED';
  return (
    <section aria-label="Phase timeline" className="bg-surface border-b border-border px-xl py-md">
      <ol className={`max-w-[1100px] mx-auto grid grid-cols-2 sm:grid-cols-4 ${shown.length > 7 ? 'lg:grid-cols-8' : 'lg:grid-cols-7'} gap-sm items-center`}>
        {shown.map((step, i) => {
          const isDone = done[i] && (current === -1 || i < current);
          const isCurrent = i === current && iteration.state !== 'CANCELED';
          const status = isDone ? 'done' : isCurrent ? (working ? 'in progress' : 'waiting') : 'pending';
          return (
            <li key={step.label} aria-current={isCurrent ? 'step' : undefined} className="flex items-center gap-xs min-w-0">
              {isDone ? (
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-success text-surface shrink-0"><Check size={12} strokeWidth={2.75} aria-hidden="true" /></span>
              ) : isCurrent && working ? (
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary ring-2 ring-primary-muted text-surface animate-blue-pulse shrink-0"><RefreshCw size={11} strokeWidth={2.5} className="animate-spin-slow" aria-hidden="true" /></span>
              ) : isCurrent ? (
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-accent ring-2 ring-accent-muted text-surface shrink-0"><Pause size={11} strokeWidth={2.5} aria-hidden="true" /></span>
              ) : (
                <span className="w-5 h-5 rounded-full bg-surface-sunken border border-border-strong shrink-0" />
              )}
              <span className={`font-label text-label truncate ${isCurrent ? 'text-foreground font-semibold' : 'text-foreground-muted'}`}>
                {step.label}<span className="sr-only">: {status}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
