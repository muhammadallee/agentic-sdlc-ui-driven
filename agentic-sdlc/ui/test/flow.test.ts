import { describe, expect, it } from 'vitest';
import { buildFlow, duration } from '../src/flow.ts';
import type { Iteration, IterationWork, PhaseName } from '../src/types.ts';

const names = ['discovery', 'requirements', 'specify', 'clarify_apply', 'architecture_assess', 'architecture_design', 'planning', 'implementation', 'verification', 'merge'] as PhaseName[];
function iteration(over: Partial<Iteration>, status: Partial<Record<PhaseName, string>> = {}): Iteration {
  return {
    id: 'I-0001', flow: 'feature', state: 'RUNNING', waiting_for: null, gate: null, gates: {}, questions: null, blocker: null, passes: { used: 0, max: 3 },
    phases: Object.fromEntries(names.map((n) => [n, { status: status[n] ?? 'PENDING', generation: 1, error: null }])), ...over,
  } as unknown as Iteration;
}
const states = (i: Iteration, work: IterationWork | null = null) => Object.fromEntries(buildFlow(i, work).stages.map((s) => [s.id, s.state]));
const approved = { status: 'APPROVED', actor_id: 'ali', timestamp: '2026-12-20T00:00:00Z' } as never;

describe('buildFlow', () => {
  it('waits for a start before anything runs', () => {
    expect(states(iteration({ state: 'READY' }))).toMatchObject({ intake: 'gate', reqs: 'pending', signoff: 'pending', release: 'pending' });
    expect(buildFlow(iteration({ state: 'READY' }), null).completed).toBe(0);
  });
  it('marks the gate a person has to decide, and offers the review there', () => {
    const { stages } = buildFlow(iteration({ state: 'WAITING_GATE', gate: { id: 'G1', opened_at: '', artifact_hashes: {} } }, { requirements: 'SUCCEEDED' }), null);
    expect(stages.find((s) => s.id === 'reqs')).toMatchObject({ state: 'gate', badge: 'G1 WAITING', opens: 'review' });
    expect(stages.filter((s) => s.opens)).toHaveLength(1);
  });
  it('sends open questions to the specification', () => {
    const { stages } = buildFlow(iteration({ state: 'WAITING_CLARIFICATION', waiting_for: 'questions', gates: { G1: approved } }), null);
    expect(stages.find((s) => s.id === 'spec')).toMatchObject({ state: 'gate', opens: 'question' });
  });
  it('shows a lane without packages as not needed, once the plan is known', () => {
    const work = { packages: [{ id: 'WP-1', title: 'Save links', repository: 'backend' }], runs: [{ id: 'r', phase: 'implementation', label: 'WP-1', status: 'running', cost_usd: 0, error: null }], attempts: [] } as unknown as IterationWork;
    expect(states(iteration({ gates: { G1: approved, G2: approved, G3: approved, G4: approved } }, { implementation: 'RUNNING' }), work)).toMatchObject({ backend: 'active', frontend: 'skipped' });
  });
  it('adds the baseline to a brownfield flow only', () => {
    expect(states(iteration({ flow: 'brownfield' }))).toHaveProperty('baseline');
    expect(states(iteration({}))).not.toHaveProperty('baseline');
  });
  it('puts the service where it is decided: before the requirements, or after them when the request was unclear', () => {
    const order = (over: Partial<Iteration>) => buildFlow(iteration(over), null).stages.map((s) => s.id).slice(1, 4);
    const phases = { ...iteration({}).phases, service_fit: { status: 'SUCCEEDED' }, service_check: { status: 'PENDING' } } as unknown as Iteration['phases'];
    const unsure = { recommendation: { action: 'unsure' }, first: { action: 'unsure' }, decision: null } as unknown as NonNullable<Iteration['service']>;
    expect(order({ phases })).toEqual(['service', 'reqs', 'spec']);
    expect(order({ phases, service: unsure })).toEqual(['reqs', 'service', 'spec']);
    expect(order({ phases, flow: 'brownfield', service: { ...unsure, adds_baseline: true } })).toEqual(['reqs', 'service', 'baseline']);
    expect(states(iteration({ phases, service: unsure }))).toMatchObject({ reqs: 'active', service: 'pending' });
    const asks = buildFlow(iteration({ phases, service: unsure, state: 'WAITING_CLARIFICATION', waiting_for: 'service_questions' }), null).stages.find((s) => s.id === 'service');
    expect(asks).toMatchObject({ state: 'gate', opens: 'question' });
  });
  it('says that the first service had nothing to be compared with', () => {
    expect(buildFlow(iteration({ first_service: true }), null).stages[1]).toMatchObject({ id: 'service', state: 'done', description: expect.stringContaining('no services yet') });
    expect(states(iteration({ first_service: true, scope: { builds: 'frontend', decided_by: 'requirements', reason: '' } }))).not.toHaveProperty('service');
    expect(states(iteration({}))).not.toHaveProperty('service');
  });
  it('keeps every stage inside the graph', () => {
    for (const s of buildFlow(iteration({ flow: 'brownfield' }), null).stages) expect(s.left > 0 && s.left < 100 && s.top > 0 && s.top < 100).toBe(true);
  });
});

it.each([[400, '<1s'], [59_000, '59s'], [61_000, '1m 1s'], [3_720_000, '1h 2m']])('%i ms reads as %s', (ms, text) => expect(duration(ms)).toBe(text));
