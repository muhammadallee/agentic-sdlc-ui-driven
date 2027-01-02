/** What a run cost, how long it worked and how long it waited, worked out from what the engine wrote down. */
import type { JournalRows } from '../portable/handoff.ts';
import type { RequirementResults } from '../results/results.ts';
import type { IterationState } from '../state/states.ts';
import { iterationTransitions } from '../state/transitions.ts';
import type { AgentRunRecord } from './engine.ts';
import type { EngineEvent, IterationDoc } from './types.ts';

export interface RunRecord {
  iteration_id: string;
  title: string;
  state: string;
  mode: 'live' | 'simulated';
  started_at: string | null;
  ended_at: string | null;
  /** `reserved` belongs to agents that were interrupted or still work. What they really cost is not known. */
  cost_usd: { spent: number; reserved: number; limit: number };
  agent_runs: { total: number; failed: number; interrupted: number };
  passes: { used: number; max: number; repeated_failures: number };
  /** `working` contains the time the service was stopped in the middle of a stage. */
  time_ms: { total: number; working: number; waiting_for_person: number };
  /** How often the service stopped while a stage was running. */
  interruptions: number;
  fixes_by_hand: number;
  /** Null until requirements have results of their own. */
  unknown_requirements: number | null;
  /** It came from another computer. The times and counts from before that are not in this record. */
  imported: boolean;
}

const WAITS_FOR_PERSON: ReadonlySet<IterationState> = new Set(['WAITING_CLARIFICATION', 'WAITING_GATE', 'REAPPROVAL_REQUIRED', 'PAUSED', 'BLOCKED', 'MANUAL_FIX_REQUIRED']);
const OVER: ReadonlySet<IterationState> = new Set(['COMPLETED', 'CANCELED']);
const LEADS_TO = new Map(iterationTransitions.map((t) => [t.event, t.to]));

export function runRecord(
  doc: IterationDoc, rows: { jobs: JournalRows['jobs']; agent_runs: readonly AgentRunRecord[]; limit_usd: number; results?: RequirementResults }, events: readonly EngineEvent[], now: string,
): RunRecord {
  const own = events.filter((e) => e.iteration_id === doc.id);
  const at = (time: string) => new Date(time).getTime();
  let state: IterationState | null = null;
  let before: IterationState = 'RUNNING';
  let since = 0;
  let started: string | null = null;
  let ended: string | null = null;
  let working = 0;
  let waiting = 0;
  const count = (until: string) => {
    if (started === null || state === null || OVER.has(state)) return;
    const passed = Math.max(0, at(until) - since);
    if (WAITS_FOR_PERSON.has(state)) waiting += passed;
    else working += passed;
  };
  for (const event of own) {
    const imported = event.type === 'iteration.imported';
    const to = imported ? 'PAUSED' : LEADS_TO.get(event.type);
    if (to === undefined) continue;
    count(event.occurred_at);
    const next: IterationState = to === '@previous' ? before : to;
    // Paused while blocked and the like cannot happen, so one state to go back to is enough.
    if ((next === 'PAUSED' || next === 'BLOCKED') && state !== null && state !== next) before = state;
    state = next;
    since = at(event.occurred_at);
    if (started === null && (imported || next === 'RUNNING')) started = event.occurred_at;
    if (OVER.has(next)) ended = event.occurred_at;
  }
  count(now);
  const costs = (statuses: AgentRunRecord['status'][]) => rows.agent_runs.filter((r) => statuses.includes(r.status)).reduce((sum, r) => sum + r.cost_usd, 0);
  const runs = (status: AgentRunRecord['status']) => rows.agent_runs.filter((r) => r.status === status).length;
  return {
    iteration_id: doc.id, title: doc.title, state: doc.state, mode: doc.mode, started_at: started, ended_at: ended,
    cost_usd: { spent: costs(['succeeded', 'failed']), reserved: costs(['running', 'interrupted']), limit: rows.limit_usd },
    agent_runs: { total: rows.agent_runs.length, failed: runs('failed'), interrupted: runs('interrupted') },
    passes: { used: doc.passes.used, max: doc.passes.max, repeated_failures: own.filter((e) => e.type === 'phase.failed' && typeof e.data.repeats_pass === 'number').length },
    time_ms: { total: working + waiting, working, waiting_for_person: waiting },
    // Several stages can be cut off by one stop, and they all end at the same moment.
    interruptions: new Set(rows.jobs.filter((j) => j.status === 'interrupted').map((j) => j.ended_at)).size,
    fixes_by_hand: own.filter((e) => e.type === 'manual_fix.captured').length,
    unknown_requirements: rows.results?.recorded ? rows.results.current.filter((r) => r.value === 'unknown').length : null,
    imported: own.some((e) => e.type === 'iteration.imported'),
  };
}

const money = (usd: number) => `$${usd.toFixed(2)}`;
function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return `${Math.round(ms / 1000)} s`;
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function renderRunRecord(record: RunRecord): string {
  const { cost_usd: cost, agent_runs: runs, passes, time_ms: time } = record;
  const rows: [string, string][] = [
    ['State', record.state],
    ['Kind', record.mode === 'live' ? 'Live' : 'Practice run'],
    ['Started', record.started_at ?? 'not yet'],
    ['Ended', record.ended_at ?? 'not yet'],
    ['Cost', `${money(cost.spent)} of ${money(cost.limit)}`],
    ...(cost.reserved > 0 ? [['Cost not known', `up to ${money(cost.reserved)}, for agents that were cut off or still work`] as [string, string]] : []),
    ['Agent runs', `${runs.total}, of which ${runs.failed} failed and ${runs.interrupted} were cut off`],
    ['Build passes', `${passes.used} of ${passes.max}. An old failure came back ${passes.repeated_failures} times`],
    ['Total time', duration(time.total)],
    ['Working', `${duration(time.working)}${record.interruptions > 0 ? ', with the time the service was stopped in the middle of a stage' : ''}`],
    ['Waiting for a person', duration(time.waiting_for_person)],
    ['Service stopped during a stage', String(record.interruptions)],
    ['Fixes by hand', String(record.fixes_by_hand)],
    ['Requirements without a result', record.unknown_requirements === null ? 'not measured yet' : String(record.unknown_requirements)],
  ];
  return [
    `# ${record.iteration_id}: ${record.title.replace(/\s+/g, ' ')}`,
    ...(record.imported ? ['This work came from another computer. Times and counts from before that are not included.'] : []),
    ['| | |', '|---|---|', ...rows.map(([name, value]) => `| ${name} | ${value} |`)].join('\n'),
    '## For the owner',
    '- My minutes:\n- Was the change wanted:\n- What I changed by hand:\n- What I would do differently:',
  ].join('\n\n') + '\n';
}
