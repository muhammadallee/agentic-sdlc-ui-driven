import { describe, expect, it } from 'vitest';
import { buildFlow, currentStep, duration, progress } from '../src/flow.ts';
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
  it('counts and names the stages as the Details page does, with the build as one', () => {
    for (const over of [{}, { flow: 'defect_fix' }, { flow: 'brownfield' }, { mode: 'live' }, { state: 'READY' }, { gates: { G1: approved, G2: approved } }] as Partial<Iteration>[]) {
      const i = iteration(over);
      const { steps, completed, stages } = buildFlow(i, null);
      const shown = progress(i);
      expect(steps).toEqual(shown.steps.map((s) => s.name));
      expect(completed).toBe(shown.done.filter((d, n) => d && (shown.current === -1 || n < shown.current)).length);
      expect([...new Set(stages.map((s) => s.step))]).toEqual(steps);
      expect(stages.filter((s) => s.step === 'Build').map((s) => s.id)).toEqual(['backend', 'frontend', 'tests', 'converge', 'security', 'signoff']);
    }
    expect(buildFlow(iteration({ state: 'COMPLETED', gates: { G1: approved, G2: approved, G3: approved, G4: approved, G5: approved } }, { merge: 'SUCCEEDED' }), null)).toMatchObject({ completed: 7 });
  });
  it('does not repeat in the stage that it waits for a person', () => {
    const at = (over: Partial<Iteration>, id: string) => buildFlow(iteration(over), null).stages.find((s) => s.id === id)?.description;
    expect(at({ state: 'WAITING_GATE', gate: { id: 'G1', opened_at: '', artifact_hashes: {} } }, 'reqs')).toBe(at({}, 'reqs'));
    expect(at({ state: 'WAITING_CLARIFICATION', waiting_for: 'architecture_selection', gates: { G1: approved, G2: approved } }, 'arch')).toBe(at({}, 'arch'));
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
  it('leaves out a lane without packages, once the plan is known', () => {
    const work = { packages: [{ id: 'WP-1', title: 'Save links', repository: 'backend' }], runs: [{ id: 'r', phase: 'implementation', label: 'WP-1', status: 'running', cost_usd: 0, error: null }], attempts: [] } as unknown as IterationWork;
    expect(states(iteration({ gates: { G1: approved, G2: approved, G3: approved, G4: approved } }, { implementation: 'RUNNING' }), work)).toEqual(expect.not.objectContaining({ frontend: expect.anything() }));
  });
  it('keeps the branches open until the requirements are approved, then draws only what is built', () => {
    const scope = { builds: 'frontend', decided_by: 'requirements', reason: '' } as const;
    const open = buildFlow(iteration({ scope }), null);
    expect(open.stages.filter((s) => s.maybe).map((s) => s.id)).toEqual(['backend', 'frontend', 'tests']);
    expect(open.edges.filter((e) => e.maybe)).toHaveLength(6);
    expect(open.summary).toMatch(/settled when the requirements are approved/);
    const after = buildFlow(iteration({ scope, gates: { G1: approved } }), null);
    expect(after.stages.map((s) => s.id)).not.toContain('backend');
    expect(after.stages.some((s) => s.maybe)).toBe(false);
    expect(after.edges.some((e) => e.from === 'backend' || e.to === 'backend')).toBe(false);
    expect(after.summary).toBe('Builds a frontend, without a backend or a database.');
    expect(buildFlow(iteration({ gates: { G1: approved } }), null).summary).toBe('Builds a backend and a frontend.');
  });
  it('follows a person who chose what is built, and opens again when the requirements are', () => {
    expect(buildFlow(iteration({ scope: { builds: 'backend', decided_by: 'person', reason: '' } }), null).summary).toBe('Builds a backend, without a frontend.');
    const again = iteration({ state: 'REAPPROVAL_REQUIRED', scope: { builds: 'backend', decided_by: 'requirements', reason: '' }, gates: { G1: approved }, reapproval: { gates: [{ id: 'G1', changed: [] }] } });
    expect(buildFlow(again, null).stages.map((s) => s.id)).toContain('frontend');
  });
  it('adds the baseline to a brownfield flow only', () => {
    expect(states(iteration({ flow: 'brownfield' }))).toHaveProperty('baseline');
    expect(states(iteration({}))).not.toHaveProperty('baseline');
  });
  it('has no stage of its own for where the work belongs: that is part of the requirements', () => {
    const order = (over: Partial<Iteration>) => buildFlow(iteration(over), null).stages.map((s) => s.id).slice(1, 4);
    const phases = { ...iteration({}).phases, service_fit: { status: 'SUCCEEDED' }, service_check: { status: 'PENDING' } } as unknown as Iteration['phases'];
    const reqs = (over: Partial<Iteration>) => buildFlow(iteration({ phases, ...over }), null).stages.find((s) => s.id === 'reqs');
    const unsure = { recommendation: { action: 'unsure' }, first: { action: 'unsure' }, decision: null } as unknown as NonNullable<Iteration['service']>;
    expect(order({ phases })).toEqual(['reqs', 'spec', 'arch']);
    expect(order({ phases, flow: 'brownfield' })).toEqual(['baseline', 'reqs', 'spec']);
    expect(reqs({ service: unsure, state: 'WAITING_CLARIFICATION', waiting_for: 'service_questions' })).toMatchObject({ state: 'gate', badge: 'QUESTIONS', opens: 'question' });
    expect(reqs({ service: unsure, state: 'WAITING_CLARIFICATION', waiting_for: 'service_decision', gates: { G1: approved } })).toMatchObject({ state: 'gate', badge: 'YOUR CHOICE' });
    const extended = { ...unsure, decision: { action: 'enhance', service: { id: 'orders', name: 'Orders', workspace_id: 'w' }, actor_id: 'ali' } } as unknown as NonNullable<Iteration['service']>;
    expect(reqs({ service: extended, gates: { G1: approved } })?.description).toContain('Extends Orders.');
    expect(reqs({ first_service: true, gates: { G1: approved } })?.description).toContain('It becomes the first service.');
  });
  it('is at the requirements while the architect looks at the request, and draws a baseline that came later after them', () => {
    const phases = { ...iteration({}).phases, service_fit: { status: 'RUNNING' }, service_check: { status: 'PENDING' } } as unknown as Iteration['phases'];
    expect(currentStep(iteration({ phases, flow: 'brownfield' })).label).toBe('Reqs');
    const late = iteration({ flow: 'brownfield', gates: { G1: approved } });
    expect(buildFlow(late, null).stages.map((s) => s.id).slice(1, 3)).toEqual(['reqs', 'baseline']);
    expect(currentStep(late).label).toBe('Baseline');
    const read = iteration({ flow: 'brownfield', gates: { G0: approved, G1: { ...(approved as object), timestamp: '2026-12-21T00:00:00Z' } as never } });
    expect(buildFlow(read, null).stages.map((s) => s.id).slice(1, 3)).toEqual(['baseline', 'reqs']);
  });
  it('keeps every stage inside the graph', () => {
    for (const s of buildFlow(iteration({ flow: 'brownfield' }), null).stages) expect(s.left > 0 && s.left < 100 && s.top > 0 && s.top < 100).toBe(true);
  });
});

it.each([[400, '<1s'], [59_000, '59s'], [61_000, '1m 1s'], [3_720_000, '1h 2m']])('%i ms reads as %s', (ms, text) => expect(duration(ms)).toBe(text));
