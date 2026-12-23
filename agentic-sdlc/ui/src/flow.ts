/** The delivery flow as the graph shows it. Everything here is read from the iteration and its journal; nothing is estimated. */
import type { GateId, Iteration, IterationWork, PhaseName } from './types.ts';

export type StageState = 'done' | 'active' | 'gate' | 'failed' | 'skipped' | 'pending';
export interface Stage {
  id: string;
  label: string;
  title: string;
  zone: 'Foundation' | 'Implement' | 'Verify and release';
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
}
export interface Edge { from: string; to: string; state: StageState }

const WORKING = new Set(['PROVISIONING', 'RUNNING', 'VERIFYING', 'FIX_REQUESTED', 'MR_OPEN', 'MERGING']);
export const isMoving = (iteration: Pick<Iteration, 'state'>) => WORKING.has(iteration.state);
export const needsPerson = (iteration: Pick<Iteration, 'state'>) =>
  ['WAITING_GATE', 'WAITING_CLARIFICATION', 'REAPPROVAL_REQUIRED', 'MANUAL_FIX_REQUIRED', 'BLOCKED'].includes(iteration.state);

/** The stages an iteration goes through, with the gate that closes each one. */
interface Step { label: string; name: string; gate?: GateId; phases: PhaseName[] }
const STEPS: Step[] = [
  { label: 'Intake', name: 'Intake', phases: [] },
  { label: 'Reqs', name: 'Requirements', gate: 'G1', phases: ['requirements'] },
  { label: 'Spec', name: 'Specification', gate: 'G2', phases: ['specify', 'clarify_apply'] },
  { label: 'Arch', name: 'Architecture', gate: 'G3', phases: ['architecture_assess', 'architecture_design'] },
  { label: 'Plan', name: 'Planning', gate: 'G4', phases: ['planning'] },
  { label: 'Build', name: 'Implementation and verification', gate: 'G5', phases: ['implementation', 'verification'] },
  { label: 'Release', name: 'Merge', phases: ['merge'] },
];
type Progress = Pick<Iteration, 'flow' | 'gates' | 'phases' | 'reapproval'>;
/** The steps of this iteration, and which one it is at. -1 when all of them are done. */
export function progress(iteration: Progress): { steps: Step[]; done: boolean[]; current: number } {
  const steps = iteration.flow === 'brownfield' ? [...STEPS.slice(0, 1), { label: 'Baseline', name: 'Existing system', gate: 'G0' as const, phases: ['discovery' as const] }, ...STEPS.slice(1)] : STEPS;
  const reopened = new Set((iteration.reapproval?.gates ?? []).map((g) => g.id));
  const done = steps.map((s) => (s.gate ? Boolean(iteration.gates[s.gate]) && !reopened.has(s.gate) : s.phases.every((p) => iteration.phases[p].status === 'SUCCEEDED')));
  return { steps, done, current: done.indexOf(false) };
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
const FOUNDATION: Definition[] = [
  { id: 'reqs', label: 'Reqs', title: 'Requirements', icon: 'checklist_rtl', phases: ['requirements'], gate: 'G1', about: 'The request becomes numbered requirements with acceptance criteria.' },
  { id: 'spec', label: 'Spec', title: 'Specification', icon: 'draw', phases: ['specify', 'clarify_apply'], gate: 'G2', about: 'The specification is written, and open questions are put to a person.' },
  { id: 'arch', label: 'Arch', title: 'Architecture', icon: 'account_tree', phases: ['architecture_assess', 'architecture_design'], gate: 'G3', about: 'Options are compared, a person chooses, and the design is written.' },
  { id: 'plan', label: 'Plan', title: 'Planning', icon: 'view_timeline', phases: ['planning'], gate: 'G4', about: 'The work is split into packages that say which files they may change.' },
];
const DECIDED = { APPROVED: 'approved', SKIPPED: 'skipped', NOT_APPLICABLE: 'not needed' };
const TODAY: Record<StageState, string> = { done: 'DONE', active: 'ACTIVE', gate: 'WAITING', failed: 'STOPPED', skipped: 'NOT NEEDED', pending: 'PENDING' };

export function buildFlow(iteration: Iteration, work: IterationWork | null): { stages: Stage[]; edges: Edge[]; completed: number } {
  const { gates, state } = iteration;
  const status = (p: PhaseName) => iteration.phases[p].status;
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
  const problem = (phases: PhaseName[]) => phases.map((p) => iteration.phases[p].error).find(Boolean);

  const intake: Stage = {
    id: 'intake', label: 'Intake', title: 'Intake', zone: 'Foundation', icon: 'move_to_inbox', left: 0, top: 50, elapsed: null,
    ...(state === 'DRAFT' || state === 'READY'
      ? { state: 'gate' as const, badge: 'READY', description: 'The request is recorded. Press Start when you want the work to begin.' }
      : { state: 'done' as const, badge: 'DONE', description: 'The request is recorded and the work has started.' }),
  };
  const chain = iteration.flow === 'brownfield' ? [BASELINE, ...FOUNDATION] : FOUNDATION;
  const foundation = [intake, ...chain.map((d): Stage => {
    let own = stateOf(d.phases, d.gate);
    if (state === 'WAITING_CLARIFICATION' && ((d.id === 'spec' && iteration.waiting_for === 'questions') || (d.id === 'arch' && iteration.waiting_for === 'architecture_selection'))) own = 'gate';
    const decision = d.gate && gates[d.gate];
    const asks = own === 'gate' && d.id === 'spec' && iteration.waiting_for === 'questions';
    const chooses = own === 'gate' && d.id === 'arch' && iteration.waiting_for === 'architecture_selection';
    return {
      id: d.id, label: d.label, title: d.title, zone: 'Foundation', icon: d.icon, state: own, left: 0, top: 50, elapsed: elapsedIn(work, d.phases), ...(d.gate ? { gate: d.gate } : {}),
      badge: decision && own !== 'gate' ? `${d.gate} ${DECIDED[decision.status].toUpperCase()}` : asks ? 'QUESTIONS' : chooses ? 'YOUR CHOICE' : own === 'gate' ? `${d.gate} WAITING` : TODAY[own],
      description: own === 'failed' ? (problem(d.phases) ?? iteration.blocker ?? 'It stopped and needs a person.')
        : asks ? 'Questions are waiting for an answer.'
          : chooses ? 'Choose the architecture to continue.'
            : own === 'gate' ? `${d.gate} is waiting for a decision.`
              : decision ? `${d.gate} ${DECIDED[decision.status]} by ${decision.actor_id} on ${new Date(decision.timestamp).toLocaleDateString()}.` : d.about,
      ...(asks ? { opens: 'question' as const } : own === 'gate' && !chooses && !reopened.size ? { opens: 'review' as const } : {}),
    };
  })];
  const step = 40 / (foundation.length - 1);
  foundation.forEach((s, i) => { s.left = 5.42 + step * i; });

  const packages = work?.packages ?? [];
  const build = stateOf(['implementation']);
  const lane = (role: 'backend' | 'frontend', top: number, icon: string): Stage => {
    const mine = packages.filter((p) => p.repository === role);
    const runs = (work?.runs ?? []).filter((r) => r.phase === 'implementation' && mine.some((p) => p.id === r.label));
    const outside = Boolean(iteration.scope && iteration.scope.builds !== 'both' && iteration.scope.builds !== role);
    const none = outside || (packages.length > 0 && mine.length === 0);
    const own: StageState = none ? 'skipped' : build === 'active' && mine.length > 0 && !runs.some((r) => r.status === 'running')
      ? (mine.every((p) => runs.some((r) => r.label === p.id && r.status === 'succeeded')) ? 'done' : 'pending') : build;
    const title = role === 'backend' ? 'Backend' : 'Frontend';
    return {
      id: role, label: title, title: `${title} code`, zone: 'Implement', icon, state: own, badge: own === 'pending' && build === 'active' ? 'QUEUED' : TODAY[own], left: 57.92, top, elapsed: null,
      description: outside ? `Not needed. ${iteration.scope?.reason ?? ''}` : none ? `The approved plan has no ${role} work.` : mine.length > 0 ? `${mine.length} work ${mine.length === 1 ? 'package' : 'packages'}: ${mine.map((p) => p.title).join(', ')}.` : `Agents write the ${role} code, one work package at a time.`,
    };
  };
  const implement: Stage[] = [
    lane('backend', 21.11, 'terminal'), lane('frontend', 50, 'devices'),
    { id: 'tests', label: 'Tests', title: 'Tests', zone: 'Implement', icon: 'biotech', state: build, badge: TODAY[build], left: 57.92, top: 78.89, elapsed: null, description: 'Each work package brings its own tests. They run again during verification.' },
  ];
  const built = elapsedIn(work, ['implementation']);
  for (const s of implement) if (s.state !== 'skipped') s.elapsed = built;

  const manual = state === 'MANUAL_FIX_REQUIRED';
  const checks: StageState = manual ? 'gate' : stateOf(['verification']);
  const verified = elapsedIn(work, ['verification']);
  const signOff = stateOf([], 'G5');
  const merge = stateOf(['merge']);
  const release: Stage[] = [
    { id: 'converge', label: 'Converge', title: 'Converge', zone: 'Verify and release', icon: 'all_inclusive', state: checks, left: 70.42, top: 50, elapsed: verified,
      badge: manual ? 'NEEDS A PERSON' : checks === 'pending' ? 'PENDING' : `PASS ${Math.max(1, iteration.passes.used)} OF ${iteration.passes.max}`,
      description: manual ? 'Verification still fails and no more passes will run on their own.' : problem(['verification']) ?? 'The checks run, and the result is compared with what was approved. Gaps go back to implementation.' },
    { id: 'security', label: 'Security', title: 'Security checks', zone: 'Verify and release', icon: 'shield_lock', state: manual ? 'pending' : checks, badge: TODAY[manual ? 'pending' : checks], left: 80.42, top: 50, elapsed: null,
      description: 'The security checks set up for each repository run with the others. Gate G5 reviews the result.' },
    { id: 'signoff', label: 'Sign Off', title: 'Sign off', zone: 'Verify and release', icon: 'verified_user', state: signOff, badge: signOff === 'done' ? 'G5 APPROVED' : signOff === 'gate' ? 'G5 WAITING' : TODAY[signOff], left: 89.17, top: 50, elapsed: null, gate: 'G5',
      description: signOff === 'gate' ? 'The finished work is waiting for your approval.' : gates.G5 ? `Approved by ${gates.G5.actor_id} on ${new Date(gates.G5.timestamp).toLocaleDateString()}.` : 'A person approves the finished code. This gate cannot be skipped.',
      ...(iteration.gate?.id === 'G5' ? { opens: 'review' as const } : {}) },
    { id: 'release', label: 'Release', title: 'Merge for release', zone: 'Verify and release', icon: 'rocket_launch', state: merge, badge: merge === 'pending' ? 'NEXT' : TODAY[merge], left: 96.25, top: 50, elapsed: elapsedIn(work, ['merge']),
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
    ...lanes.map((to): Edge => ({ from: 'plan', to, state: by(to) })),
    // A lane leads on once its own work is over.
    ...lanes.map((from): Edge => ({ from, to: 'converge', state: ['done', 'skipped'].includes(by(from)) ? (by('converge') === 'pending' ? 'pending' : by('converge')) : 'pending' })),
    ...line(['converge', 'security', 'signoff', 'release']),
  ];
  return { stages, edges, completed: stages.filter((s) => s.state === 'done' || s.state === 'skipped').length };
}
