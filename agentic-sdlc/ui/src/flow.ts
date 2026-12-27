/** The delivery flow as the graph shows it. Everything here is read from the iteration and its journal; nothing is estimated. */
import type { GateId, Iteration, IterationWork, PhaseName, Question } from './types.ts';

export type StageState = 'done' | 'active' | 'gate' | 'failed' | 'skipped' | 'pending';
export interface Stage {
  id: string;
  label: string;
  title: string;
  /** The step it is a part of. The build is drawn as several stages. */
  step: string;
  /** It runs beside the stages next to it. */
  beside?: boolean;
  icon: string;
  state: StageState;
  badge: string;
  description: string;
  /** How long its finished attempts took together, in milliseconds. Null when nothing has finished. */
  elapsed: number | null;
  /** Position in the graph, in percent. */
  left: number;
  top: number;
  gate?: GateId;
  /** Whether a person can act on it now, and what opens. */
  opens?: 'review' | 'question';
  /** It is not decided yet whether this is part of the work. It is drawn dotted. */
  maybe?: boolean;
}
export interface Edge { from: string; to: string; state: StageState; maybe?: boolean }

const WORKING = new Set(['PROVISIONING', 'RUNNING', 'VERIFYING', 'FIX_REQUESTED', 'MR_OPEN', 'MERGING']);
export const isMoving = (iteration: Pick<Iteration, 'state'>) => WORKING.has(iteration.state);
export const needsPerson = (iteration: Pick<Iteration, 'state'>) =>
  ['WAITING_GATE', 'WAITING_CLARIFICATION', 'REAPPROVAL_REQUIRED', 'MANUAL_FIX_REQUIRED', 'BLOCKED'].includes(iteration.state);

/** The questions a person is asked right now. */
export function askedQuestions(i: Pick<Iteration, 'state' | 'waiting_for' | 'questions' | 'service' | 'architecture_questions'>): Question[] {
  if (i.state !== 'WAITING_CLARIFICATION') return [];
  return (i.waiting_for === 'questions' ? i.questions?.items : i.waiting_for === 'service_questions' ? i.service?.questions : i.waiting_for === 'architecture_questions' ? i.architecture_questions : null) ?? [];
}

/** Names each separate request for a person, or null when nobody is needed. It stays the same until the request is another one. */
export function decisionKey(i: Iteration): string | null {
  if (i.handed_off_at || !needsPerson(i)) return null;
  if (i.state === 'WAITING_GATE') return i.gate ? `${i.id} ${i.gate.id} ${i.gate.opened_at}` : null;
  if (i.state !== 'WAITING_CLARIFICATION') return `${i.id} ${i.state} ${i.revision}`;
  const question = askedQuestions(i).find((q) => !q.answer);
  // Reading the tables again or saving a setting is still the same request. Another try at a stage is a new one.
  return `${i.id} ${question?.id ?? i.waiting_for ?? ''} ${Object.values(i.phases).reduce((sum, p) => sum + p.generation, 0)}`;
}

/** The stages an iteration goes through, with the gate that closes each one. */
interface Step { label: string; name: string; gate?: GateId; phases: PhaseName[] }
const REQUIREMENTS: Step = { label: 'Reqs', name: 'Requirements', gate: 'G1', phases: ['service_fit', 'requirements', 'service_check'] };
const STEPS: Step[] = [
  { label: 'Intake', name: 'Intake', phases: [] },
  { label: 'Spec', name: 'Specification', gate: 'G2', phases: ['specify', 'clarify_apply'] },
  { label: 'Arch', name: 'Architecture', gate: 'G3', phases: ['architecture_assess', 'architecture_design'] },
  { label: 'Plan', name: 'Planning', gate: 'G4', phases: ['planning'] },
  { label: 'Build', name: 'Build', gate: 'G5', phases: ['implementation', 'verification'] },
  { label: 'Merge', name: 'Merge', phases: ['merge'] },
];
/** Only a live iteration has something to prepare: the projects, the commands and the place for the checks. */
const PREPARE: Step = { label: 'Prepare', name: 'Prepare the build', phases: [] };
type Built = Pick<Iteration, 'mode' | 'setup' | 'waiting_for' | 'gates' | 'phases'>;
/** Whether the build has been let through. A build that began before this was asked counts. */
const prepared = (i: Built) => Boolean(i.gates.G4) && i.waiting_for !== 'build_setup' && (i.setup?.ready_for != null || i.phases.implementation.generation > 1 || i.phases.implementation.status !== 'PENDING');
/** The start of the flow in the order it really happens: the code of another product is read once G1 confirmed that the work belongs there. */
function opening<T>(i: Pick<Iteration, 'flow' | 'gates'>, baseline: T, requirements: T): T[] {
  const { G0, G1 } = i.gates;
  const late = G1 && (!G0 || G0.timestamp > G1.timestamp);
  return i.flow !== 'brownfield' ? [requirements] : late ? [requirements, baseline] : [baseline, requirements];
}
type Progress = Built & Pick<Iteration, 'state' | 'flow' | 'reapproval'>;
/** The steps of this iteration, and which one it is at. -1 when all of them are done. Both pages name and count these. */
export function progress(iteration: Progress): { steps: Step[]; done: boolean[]; current: number } {
  const steps: Step[] = [
    ...STEPS.slice(0, 1),
    ...opening<Step>(iteration, { label: 'Baseline', name: 'Existing system', gate: 'G0', phases: ['discovery'] }, REQUIREMENTS),
    ...STEPS.slice(1, 4), ...(iteration.mode === 'live' ? [PREPARE] : []), ...STEPS.slice(4),
  ];
  const reopened = new Set((iteration.reapproval?.gates ?? []).map((g) => g.id));
  const begun = iteration.state !== 'DRAFT' && iteration.state !== 'READY';
  const done = steps.map((s) => (s.label === 'Intake' ? begun : s === PREPARE ? prepared(iteration) : s.gate ? Boolean(iteration.gates[s.gate]) && !reopened.has(s.gate) : s.phases.every((p) => iteration.phases[p]?.status === 'SUCCEEDED')));
  // The architect looks at the request before the existing code is read. That is a part of the requirements.
  const first = iteration.phases.service_fit;
  const looking = first && (first.status !== 'SUCCEEDED' || iteration.waiting_for === 'service_questions') && !iteration.gates.G1;
  return { steps, done, current: looking && done[0] ? steps.indexOf(REQUIREMENTS) : done.indexOf(false) };
}
/** The step to look at: the one the work is at, or the last one once everything is done. */
export function currentStep(iteration: Progress): Step {
  const { steps, current } = progress(iteration);
  return steps[current] ?? steps[steps.length - 1] ?? { label: '', name: '', phases: [] };
}

export function duration(ms: number): string {
  if (ms < 1000) return '<1s';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
export const between = (from: string | undefined, to: string | null | undefined): number | null =>
  (from && to ? Math.max(0, Date.parse(to) - Date.parse(from)) : null);

export function elapsedIn(work: IterationWork | null, phases: readonly PhaseName[]): number | null {
  const times = (work?.attempts ?? []).filter((a) => phases.includes(a.phase)).map((a) => between(a.started_at, a.ended_at)).filter((t) => t !== null);
  return times.length > 0 ? times.reduce((sum, t) => sum + t, 0) : null;
}

interface Definition { id: string; label: string; title: string; icon: string; phases: PhaseName[]; gate?: GateId; about: string }
const BASELINE: Definition = { id: 'baseline', label: 'Baseline', title: 'Existing system', icon: 'manage_search', phases: ['discovery'], gate: 'G0', about: 'The existing code is read and described before anything is planned.' };
const REQS: Definition = { id: 'reqs', label: 'Reqs', title: 'Requirements', icon: 'checklist_rtl', phases: ['service_fit', 'requirements', 'service_check'], gate: 'G1', about: 'The request becomes numbered requirements with acceptance criteria. The architect says which service the work belongs in, and you decide both together.' };
const FOUNDATION: Definition[] = [
  { id: 'spec', label: 'Spec', title: 'Specification', icon: 'draw', phases: ['specify', 'clarify_apply'], gate: 'G2', about: 'The specification is written, and open questions are put to a person.' },
  { id: 'arch', label: 'Arch', title: 'Architecture', icon: 'account_tree', phases: ['architecture_assess', 'architecture_design'], gate: 'G3', about: 'Options are compared, a person chooses, and the design is written.' },
  { id: 'plan', label: 'Plan', title: 'Planning', icon: 'view_timeline', phases: ['planning'], gate: 'G4', about: 'The work is split into packages that say which files they may change.' },
];
const DECIDED = { APPROVED: 'approved', SKIPPED: 'skipped', NOT_APPLICABLE: 'not needed' };
const TODAY: Record<StageState, string> = { done: 'DONE', active: 'ACTIVE', gate: 'WAITING', failed: 'STOPPED', skipped: 'NOT NEEDED', pending: 'PENDING' };

export function buildFlow(iteration: Iteration, work: IterationWork | null): { stages: Stage[]; edges: Edge[]; completed: number; steps: string[]; summary: string } {
  const { gates, state } = iteration;
  const status = (p: PhaseName) => iteration.phases[p]?.status ?? 'PENDING';
  const reopened = new Set(state === 'REAPPROVAL_REQUIRED' ? (iteration.reapproval?.gates ?? []).map((g) => g.id) : []);

  /** The state of a stage from its phases, and the gate after them if it has one. */
  function stateOf(phases: PhaseName[], gate?: GateId): StageState {
    if (gate && (iteration.gate?.id === gate || reopened.has(gate))) return 'gate';
    const decision = gate && gates[gate];
    if (decision) return decision.status === 'NOT_APPLICABLE' ? 'skipped' : 'done';
    const all = phases.map(status);
    if (all.some((s) => s === 'FAILED' || s === 'BLOCKED')) return 'failed';
    if (all.some((s) => s === 'RUNNING')) return 'active';
    if (all.length > 0 && all.every((s) => s === 'SKIPPED')) return 'skipped';
    if (!gate && all.every((s) => s === 'SUCCEEDED' || s === 'SKIPPED')) return 'done';
    return 'pending';
  }
  const problem = (phases: PhaseName[]) => phases.map((p) => iteration.phases[p]?.error).find(Boolean);

  /** Where the work goes, once that is decided. */
  function placed(): string {
    const decision = iteration.service?.decision;
    if (decision) return decision.action === 'enhance' ? ` Extends ${decision.service?.name ?? 'an existing service'}.` : decision.action === 'new' ? ` Builds a new service, ${decision.name ?? ''}.` : ' Changes no service.';
    return iteration.first_service && iteration.scope?.builds !== 'frontend' ? ' It becomes the first service.' : '';
  }

  const intake: Stage = {
    id: 'intake', label: 'Intake', title: 'Intake', step: 'Intake', icon: 'move_to_inbox', left: 0, top: 50, elapsed: null,
    ...(state === 'DRAFT' || state === 'READY'
      ? { state: 'gate' as const, badge: 'READY', description: 'The request is recorded.' }
      : { state: 'done' as const, badge: 'DONE', description: 'The request is recorded and the work has started.' }),
  };
  const chain = [...opening(iteration, BASELINE, REQS), ...FOUNDATION];
  // The existing tables are looked at before whatever stage comes next after the requirements.
  const tablesAt = state === 'WAITING_CLARIFICATION' && iteration.waiting_for === 'existing_tables' ? chain.find((d) => ['spec', 'arch', 'plan'].includes(d.id) && stateOf(d.phases, d.gate) !== 'done')?.id : undefined;
  const foundation = [intake, ...chain.map((d): Stage => {
    let own = stateOf(d.phases, d.gate);
    if (d.id === tablesAt) own = 'gate';
    if (state === 'WAITING_CLARIFICATION' && ((d.id === 'spec' && iteration.waiting_for === 'questions') || (d.id === 'arch' && (iteration.waiting_for === 'architecture_selection' || iteration.waiting_for === 'architecture_questions'))
      || (d.id === 'reqs' && (iteration.waiting_for === 'service_questions' || iteration.waiting_for === 'service_decision')))) own = 'gate';
    const decision = d.gate && gates[d.gate];
    const asks = own === 'gate' && ((d.id === 'spec' && iteration.waiting_for === 'questions') || (d.id === 'arch' && iteration.waiting_for === 'architecture_questions') || (d.id === 'reqs' && iteration.waiting_for === 'service_questions'));
    const chooses = own === 'gate' && ((d.id === 'arch' && iteration.waiting_for === 'architecture_selection') || (d.id === 'reqs' && iteration.waiting_for === 'service_decision'));
    return {
      id: d.id, label: d.label, title: d.title, step: d.title, icon: d.icon, state: own, left: 0, top: 50, elapsed: elapsedIn(work, d.phases), ...(d.gate ? { gate: d.gate } : {}),
      badge: decision && own !== 'gate' ? `${d.gate} ${DECIDED[decision.status].toUpperCase()}` : asks ? 'QUESTIONS' : chooses ? 'YOUR CHOICE' : d.id === tablesAt ? 'YOUR TURN' : own === 'gate' ? `${d.gate} WAITING` : TODAY[own],
      // That it waits is said once, above, beside the button. Here is what the stage does.
      description: own === 'failed' ? (problem(d.phases) ?? iteration.blocker ?? 'It stopped and needs a person.')
        : decision && own !== 'gate' ? `${d.gate} ${DECIDED[decision.status]} by ${decision.actor_id} on ${new Date(decision.timestamp).toLocaleDateString()}.${d.id === 'reqs' ? placed() : ''}` : d.about,
      ...(asks ? { opens: 'question' as const } : own === 'gate' && !chooses && d.id !== tablesAt && !reopened.size ? { opens: 'review' as const } : {}),
    };
  })];
  if (iteration.mode === 'live') {
    const waits = state === 'WAITING_CLARIFICATION' && iteration.waiting_for === 'build_setup';
    const own: StageState = waits ? 'gate' : prepared(iteration) ? 'done' : 'pending';
    foundation.push({
      id: 'prepare', label: 'Prepare', title: 'Prepare the build', step: 'Prepare the build', icon: 'checklist', state: own, left: 0, top: 50, elapsed: null, badge: waits ? 'YOUR TURN' : TODAY[own],
      description: own === 'done' ? 'Everything the build needs was in place when it began.' : 'The GitLab projects, the commands that check the code, the place where they run and, if data exists already, its database are looked at. You are asked only for what is missing.',
    });
  }
  const last = foundation[foundation.length - 1]?.id ?? 'plan';
  const step = 40 / (foundation.length - 1);
  foundation.forEach((s, i) => { s.left = 5.42 + step * i; });

  const packages = work?.packages ?? [];
  const build = stateOf(['implementation']);
  // What is built is settled when the requirements are approved, or earlier if a person chose it.
  // Older iterations have no scope and build both.
  const settled = iteration.scope?.decided_by === 'person' || (Boolean(gates.G1) && !reopened.has('G1'));
  const builds = iteration.scope?.builds ?? 'both';
  const needed = (role: 'backend' | 'frontend') => packages.length > 0 ? packages.some((p) => p.repository === role) : !settled || builds === 'both' || builds === role;
  const maybe = !settled && packages.length === 0;
  const lane = (role: 'backend' | 'frontend', top: number, icon: string): Stage => {
    const mine = packages.filter((p) => p.repository === role);
    const runs = (work?.runs ?? []).filter((r) => r.phase === 'implementation' && mine.some((p) => p.id === r.label));
    const own: StageState = build === 'active' && mine.length > 0 && !runs.some((r) => r.status === 'running')
      ? (mine.every((p) => runs.some((r) => r.label === p.id && r.status === 'succeeded')) ? 'done' : 'pending') : build;
    const title = role === 'backend' ? 'Backend' : 'Frontend';
    return {
      id: role, label: title, title: `${title} code`, step: 'Build', beside: true, icon, state: own, badge: own === 'pending' && build === 'active' ? 'QUEUED' : TODAY[own], left: 57.92, top, elapsed: null,
      description: maybe ? `Whether a ${role} is needed is settled when the requirements are approved.` : mine.length > 0 ? `${mine.length} work ${mine.length === 1 ? 'package' : 'packages'}: ${mine.map((p) => p.title).join(', ')}.` : `Agents write the ${role} code, one work package at a time.`,
    };
  };
  const implement: Stage[] = [
    ...(needed('backend') ? [lane('backend', 0, 'terminal')] : []), ...(needed('frontend') ? [lane('frontend', 0, 'devices')] : []),
    { id: 'tests', label: 'Tests', title: 'Tests', step: 'Build', beside: true, icon: 'biotech', state: build, badge: TODAY[build], left: 57.92, top: 78.89, elapsed: null, description: 'Each work package brings its own tests. They run again during verification.' },
  ];
  const built = elapsedIn(work, ['implementation']);
  implement.forEach((s, i) => {
    s.elapsed = built;
    s.top = implement.length === 3 ? [21.11, 50, 78.89][i] ?? 50 : [33, 67][i] ?? 50;
    if (maybe) s.maybe = true;
  });

  const manual = state === 'MANUAL_FIX_REQUIRED';
  const checks: StageState = manual ? 'gate' : stateOf(['verification']);
  const verified = elapsedIn(work, ['verification']);
  const signOff = stateOf([], 'G5');
  const merge = stateOf(['merge']);
  const release: Stage[] = [
    { id: 'converge', label: 'Final check', title: 'Final check', step: 'Build', icon: 'all_inclusive', state: checks, left: 70.42, top: 50, elapsed: verified,
      badge: manual ? 'NEEDS A PERSON' : checks === 'pending' ? 'PENDING' : `PASS ${Math.max(1, iteration.passes.used)} OF ${iteration.passes.max}`,
      description: (!manual && problem(['verification']) ) || 'The checks run, and the result is compared with what was approved. Gaps go back to the build.' },
    { id: 'security', label: 'Security', title: 'Security checks', step: 'Build', icon: 'shield_lock', state: manual ? 'pending' : checks, badge: TODAY[manual ? 'pending' : checks], left: 80.42, top: 50, elapsed: null,
      description: 'The security checks set up for each repository run with the others. Review G5 looks at the result.' },
    { id: 'signoff', label: 'Sign off', title: 'Sign off', step: 'Build', icon: 'verified_user', state: signOff, badge: signOff === 'done' ? 'G5 APPROVED' : signOff === 'gate' ? 'G5 WAITING' : TODAY[signOff], left: 89.17, top: 50, elapsed: null, gate: 'G5',
      description: gates.G5 && signOff !== 'gate' ? `Approved by ${gates.G5.actor_id} on ${new Date(gates.G5.timestamp).toLocaleDateString()}.` : 'A person approves the finished code. This review cannot be skipped.',
      ...(iteration.gate?.id === 'G5' ? { opens: 'review' as const } : {}) },
    { id: 'release', label: 'Merge', title: 'Merge', step: 'Merge', icon: 'rocket_launch', state: merge, badge: merge === 'pending' ? 'NEXT' : TODAY[merge], left: 96.25, top: 50, elapsed: elapsedIn(work, ['merge']),
      description: problem(['merge']) ?? (merge === 'done' ? 'Merged. It can go into the next release.' : 'The merge requests are opened and merged. Then the work can be released.') },
  ];

  const stages = [...foundation, ...implement, ...release];
  if (state === 'CANCELED') for (const s of stages) if (s.state === 'active') { s.state = 'pending'; s.badge = 'CANCELED'; }
  // Between two phases nothing is marked as running, although the work goes on with the next one.
  if (isMoving(iteration) && !stages.some((s) => ['active', 'gate', 'failed'].includes(s.state))) {
    const next = stages.find((s) => s.state === 'pending');
    if (next) { next.state = 'active'; next.badge = TODAY.active; }
  }
  const by = (id: string) => stages.find((s) => s.id === id)?.state ?? 'pending';
  const line = (ids: string[]): Edge[] => ids.slice(1).map((to, i) => ({ from: ids[i] ?? '', to, state: by(to) }));
  const lanes = implement.map((s) => s.id);
  const edges = [
    ...line(foundation.map((s) => s.id)),
    ...lanes.map((to): Edge => ({ from: last, to, state: by(to), ...(maybe ? { maybe } : {}) })),
    // A lane leads on once its own work is over.
    ...lanes.map((from): Edge => ({ from, to: 'converge', state: ['done', 'skipped'].includes(by(from)) ? (by('converge') === 'pending' ? 'pending' : by('converge')) : 'pending', ...(maybe ? { maybe } : {}) })),
    ...line(['converge', 'security', 'signoff', 'release']),
  ];
  const [backend, frontend] = [needed('backend'), needed('frontend')];
  const { steps, done, current: at } = progress(iteration);
  const storesNothing = backend && iteration.scope?.data?.need === 'none' ? ' Nothing is stored.' : '';
  const summary = maybe ? 'What is built is settled when the requirements are approved.' : backend && frontend ? 'Builds a backend and a frontend.' : backend ? 'Builds a backend, without a frontend.' : 'Builds a frontend, without a backend or a database.';
  return { summary: `${summary}${maybe ? '' : storesNothing}`, stages, edges, completed: done.filter((d, i) => d && (at === -1 || i < at)).length, steps: steps.map((s) => s.name) };
}
