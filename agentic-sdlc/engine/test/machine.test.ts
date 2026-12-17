import { describe, expect, it } from 'vitest';
import { resolveTransition, TransitionError } from '../src/state/machine.ts';
import { ITERATION_STATES, ROLES } from '../src/state/states.ts';
import { iterationTransitions as table } from '../src/state/transitions.ts';

const allPreconditions = new Set(table.flatMap((t) => [...t.preconditions]));
const commands = [...new Set(table.map((t) => t.command))];

function codeOf(fn: () => unknown): string {
  try {
    fn();
    return 'ok';
  } catch (e) {
    if (e instanceof TransitionError) return e.code;
    throw e;
  }
}

describe('resolveTransition', () => {
  // Every command x state x role, checked against the table itself.
  for (const command of commands) {
    it(`${command}: allowed exactly where the table says`, () => {
      for (const state of ITERATION_STATES) {
        for (const role of ROLES) {
          const ofCommand = table.filter((t) => t.command === command);
          const match = ofCommand.find((t) => t.from.includes(state));
          const expected = !ofCommand.some((t) => t.roles.includes(role))
            ? 'forbidden_role'
            : !match
              ? 'illegal_state'
              : match.roles.includes(role)
                ? 'ok'
                : 'forbidden_role';
          expect(
            codeOf(() => resolveTransition(table, { command, state, previous: 'RUNNING', role, satisfied: allPreconditions })),
            `${command} from ${state} as ${role}`,
          ).toBe(expected);
        }
      }
    });
  }

  it('refuses when a precondition is not satisfied, naming it', () => {
    expect(() =>
      resolveTransition(table, { command: 'gate_approve', state: 'WAITING_GATE', previous: null, role: 'owner', satisfied: new Set(['gate_revision_matches']) }),
    ).toThrow(/gate_inputs_unchanged/);
  });
  it('records the state being left when pausing', () => {
    const r = resolveTransition(table, { command: 'pause', state: 'WAITING_GATE', previous: null, role: 'owner', satisfied: new Set() });
    expect(r).toMatchObject({ to: 'PAUSED', previous: 'WAITING_GATE', event: 'iteration.paused' });
  });
  it('returns to the recorded state on resume and clears it', () => {
    const r = resolveTransition(table, { command: 'resume', state: 'PAUSED', previous: 'WAITING_GATE', role: 'owner', satisfied: allPreconditions });
    expect(r).toMatchObject({ to: 'WAITING_GATE', previous: null });
  });
  it('refuses to resume when no previous state was recorded', () => {
    expect(codeOf(() => resolveTransition(table, { command: 'resume', state: 'PAUSED', previous: null, role: 'owner', satisfied: allPreconditions }))).toBe('precondition_failed');
  });
  it('rejects an unknown command', () => {
    expect(codeOf(() => resolveTransition(table, { command: 'teleport', state: 'RUNNING', previous: null, role: 'owner', satisfied: allPreconditions }))).toBe('illegal_state');
  });
});
