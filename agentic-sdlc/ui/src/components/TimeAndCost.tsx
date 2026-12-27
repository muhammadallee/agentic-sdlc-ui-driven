import { between, duration } from '../flow.ts';
import type { IterationWork } from '../types.ts';
import { card, note, phaseLabels } from './ui.ts';

/** Real durations and costs from the journal. A bar is that phase's share of the longest one. */
export function TimeAndCost({ work }: { work: IterationWork | null }) {
  const rows = new Map<string, { ms: number; tries: number; cost: number; active: boolean }>();
  const row = (phase: string) => {
    const found = rows.get(phase) ?? { ms: 0, tries: 0, cost: 0, active: false };
    rows.set(phase, found);
    return found;
  };
  for (const a of work?.attempts ?? []) {
    const r = row(a.phase);
    r.ms += between(a.started_at, a.ended_at) ?? 0;
    r.tries += 1;
  }
  for (const run of work?.runs ?? []) {
    const r = row(run.phase);
    r.cost += run.cost_usd;
    if (run.status === 'running') {
      r.active = true;
      r.ms += between(run.started_at, new Date().toISOString()) ?? 0;
    }
  }
  const longest = Math.max(1, ...[...rows.values()].map((r) => r.ms));
  const total = [...rows.values()].reduce((sum, r) => sum + r.ms, 0);
  return (
    <section aria-labelledby="time-heading" className={`${card} flex flex-col gap-md min-[1700px]:order-3`}>
      <div className="flex items-center justify-between gap-sm">
        <h2 id="time-heading" className="font-h3 text-h3 text-foreground">Time and cost</h2>
        {rows.size > 0 && <span className="font-mono text-mono text-foreground-muted tabular-nums">{duration(total)} of work</span>}
      </div>
      {rows.size === 0 ? <p className={note}>Times and costs appear here once a stage has run.</p> : (
        <ul className="flex flex-col gap-sm">
          {[...rows].map(([phase, r]) => (
            <li key={phase} className="flex flex-col gap-xs">
              <span className="flex items-baseline justify-between gap-sm">
                <span className="font-label text-label text-foreground">{phaseLabels[phase] ?? phase}{r.tries > 1 && <span className="text-foreground-muted">, {r.tries} attempts</span>}</span>
                <span className="font-mono text-mono text-foreground-muted tabular-nums">{duration(r.ms)}{r.cost > 0 && `, $${r.cost.toFixed(2)}`}</span>
              </span>
              <span className="relative h-2 w-full rounded-full bg-surface-sunken border border-border overflow-hidden" aria-hidden="true">
                <span className={`block h-full rounded-full ${r.active ? 'bg-primary' : 'bg-success'}`} style={{ width: `${Math.max(2, (r.ms / longest) * 100)}%` }} />
                {r.active && <span className="absolute inset-y-0 w-16 bg-gradient-to-r from-transparent via-white/50 to-transparent animate-signal-sweep" />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
