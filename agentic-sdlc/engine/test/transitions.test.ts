import { describe, expect, it } from 'vitest';
import { ITERATION_STATES, PHASE_STATES, RELEASE_STATES, WORK_PACKAGE_STATES } from '../src/state/states.ts';
import {
  iterationTransitions, phaseTransitions, releaseTransitions, workPackageTransitions,
  type Transition,
} from '../src/state/transitions.ts';

const tables: [string, readonly string[], readonly Transition<string>[], string][] = [
  ['iteration', ITERATION_STATES, iterationTransitions, 'DRAFT'],
  ['phase', PHASE_STATES, phaseTransitions, 'PENDING'],
  ['work package', WORK_PACKAGE_STATES, workPackageTransitions, 'PENDING'],
  ['release', RELEASE_STATES, releaseTransitions, 'DRAFT'],
];

/** States reachable from `start` along concrete edges, never entering a state in `without`. */
function reachable(table: readonly Transition<string>[], start: string, without: string[] = []): Set<string> {
  const seen = new Set([start]);
  const queue = [start];
  for (let s = queue.shift(); s !== undefined; s = queue.shift()) {
    for (const t of table) {
      if (t.to === '@previous' || !t.from.includes(s) || without.includes(t.to) || seen.has(t.to)) continue;
      seen.add(t.to);
      queue.push(t.to);
    }
  }
  return seen;
}

describe.each(tables)('%s transitions', (_name, states, table, initial) => {
  it('only mention declared states', () => {
    for (const t of table) {
      for (const s of t.from) expect(states).toContain(s);
      if (t.to !== '@previous') expect(states).toContain(t.to);
    }
  });
  it('make every declared state reachable from the initial state', () => {
    expect([...reachable(table, initial)].sort()).toEqual([...states].sort());
  });
  it('have unique ids', () => {
    const ids = table.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('declare who may fire them and which durable event they emit', () => {
    for (const t of table) {
      expect(t.roles.length, t.id).toBeGreaterThan(0);
      expect(t.event, t.id).toMatch(/^[a-z_]+\.[a-z_]+$/);
    }
  });
  it('never let a worker or a viewer change state', () => {
    for (const t of table) {
      expect(t.roles, t.id).not.toContain('worker');
      expect(t.roles, t.id).not.toContain('viewer');
    }
  });
  it('are unambiguous: one transition per (source state, command)', () => {
    const keys = table.flatMap((t) => t.from.map((s) => `${s} ${t.command}`));
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });
});

const by = <S extends string>(table: readonly Transition<S>[], command: string) =>
  table.filter((t) => t.command === command);

describe('iteration safety rules', () => {
  it.each(['COMPLETED', 'CANCELED'])('%s is terminal', (state) => {
    expect(iterationTransitions.filter((t) => (t.from as readonly string[]).includes(state))).toEqual([]);
  });
  it('gate decisions belong to owner or approver only', () => {
    for (const command of ['gate_approve', 'gate_fix', 'gate_skip', 'reapprove']) {
      const found = by(iterationTransitions, command);
      expect(found.length, command).toBeGreaterThan(0);
      for (const t of found) expect([...t.roles].sort(), command).toEqual(['approver', 'owner']);
    }
  });
  it('skip is conditional on the gate being skippable', () => {
    for (const t of by(iterationTransitions, 'gate_skip')) expect(t.preconditions).toContain('gate_is_skippable');
  });
  it('merge requests open only after the final gate is approved', () => {
    for (const t of by(iterationTransitions, 'open_merge_requests')) expect(t.preconditions).toContain('final_gate_approved');
  });
  it('an automatic retry of implementation needs remaining pass budget', () => {
    for (const t of by(iterationTransitions, 'verification_retry')) expect(t.preconditions).toContain('pass_budget_remaining');
  });
  it('another automated run after exhaustion needs a human', () => {
    for (const t of by(iterationTransitions, 'authorize_new_run')) expect(t.roles).not.toContain('engine');
  });
  it('every way into PAUSED or BLOCKED records the state to return to', () => {
    const into = iterationTransitions.filter((t) => t.to === 'PAUSED' || t.to === 'BLOCKED');
    expect(into.length).toBeGreaterThan(0);
    for (const t of into) expect(t.effects, t.id).toContain('record_previous_state');
  });
  it('resume returns to the state that was paused', () => {
    expect(by(iterationTransitions, 'resume').map((t) => t.to)).toEqual(['@previous']);
  });
  it('cannot be canceled once merging has started', () => {
    for (const t of by(iterationTransitions, 'cancel')) {
      expect(t.from).not.toContain('MERGING');
      expect(t.from).not.toContain('MERGED');
    }
  });
  it('cannot reach MERGED without passing through MR_OPEN', () => {
    expect(reachable(iterationTransitions, 'DRAFT', ['MR_OPEN']).has('MERGED')).toBe(false);
  });
});

describe('release safety rules', () => {
  it.each(['READY_TO_TAG', 'WAITING_PIPELINES', 'PREPARING_DOCS', 'WAITING_MERGES'])('no path reaches TAGGING without passing through %s', (mustPass) => {
    expect(reachable(releaseTransitions, 'DRAFT', [mustPass]).has('TAGGING')).toBe(false);
  });
  it('nothing happens to tags before a human authorizes the release', () => {
    expect(reachable(releaseTransitions, 'DRAFT', ['AUTHORIZED'])).toEqual(new Set(['DRAFT', 'CANCELED']));
  });
  it('only the engine may declare a release ready to tag', () => {
    const into = releaseTransitions.filter((t) => t.to === 'READY_TO_TAG');
    expect(into.length).toBeGreaterThan(0);
    for (const t of into) expect(t.roles).toEqual(['engine']);
  });
  it('tagging starts automatically: the engine fires it, no second human click', () => {
    expect(by(releaseTransitions, 'begin_tagging').map((t) => t.roles)).toEqual([['engine']]);
  });
  it('tagging re-verifies pipelines, heads and approvals at the last moment', () => {
    for (const t of by(releaseTransitions, 'begin_tagging')) {
      expect(t.preconditions).toEqual(expect.arrayContaining([
        'all_required_pipelines_succeeded', 'candidate_heads_unchanged', 'approvals_valid', 'release_intent_persisted',
      ]));
    }
  });
  it('PUBLISHED is reachable only through PUBLISHING', () => {
    expect(reachable(releaseTransitions, 'DRAFT', ['PUBLISHING']).has('PUBLISHED')).toBe(false);
  });
  it('PUBLISHED and CANCELED are terminal', () => {
    for (const s of ['PUBLISHED', 'CANCELED']) {
      expect(releaseTransitions.filter((t) => (t.from as readonly string[]).includes(s))).toEqual([]);
    }
  });
  it('cannot be canceled once tagging has begun', () => {
    for (const t of by(releaseTransitions, 'cancel')) {
      for (const s of ['TAGGING', 'TAGGED', 'PUBLISHING', 'PARTIAL_TAG', 'PARTIAL_PUBLISH']) expect(t.from).not.toContain(s);
      expect(t.preconditions).toContain('no_tag_created');
    }
  });
  it('a partial tag resumes against the frozen intent', () => {
    for (const t of by(releaseTransitions, 'resume_tagging')) expect(t.preconditions).toContain('frozen_intent_verified');
  });
  it('unblocking cannot jump back into READY_TO_TAG with old evidence', () => {
    for (const t of releaseTransitions.filter((t) => t.from.includes('BLOCKED') && t.command !== 'cancel')) {
      expect(t.to).toBe('AUTHORIZED');
    }
  });
});
