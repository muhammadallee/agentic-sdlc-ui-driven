/** Executes the transition tables from `transitions.ts`. Pure: no I/O, no clock. */
import type { Role } from './states.ts';
import type { Transition } from './transitions.ts';

export type TransitionErrorCode = 'illegal_state' | 'forbidden_role' | 'precondition_failed';

export class TransitionError extends Error {
  readonly code: TransitionErrorCode;
  constructor(code: TransitionErrorCode, message: string) {
    super(message);
    this.name = 'TransitionError';
    this.code = code;
  }
}

export interface TransitionRequest<S extends string> {
  command: string;
  state: S;
  previous: S | null;
  role: Role;
  /** Names of the preconditions the caller has verified. */
  satisfied: ReadonlySet<string>;
}

export interface TransitionResult<S extends string> {
  to: S;
  previous: S | null;
  event: string;
  effects: readonly string[];
}

export function resolveTransition<S extends string>(
  table: readonly Transition<S>[],
  req: TransitionRequest<S>,
): TransitionResult<S> {
  const ofCommand = table.filter((t) => t.command === req.command);
  if (ofCommand.length === 0) throw new TransitionError('illegal_state', `unknown command ${req.command}`);
  // Role first: someone who may never issue this command learns nothing about the current state.
  if (!ofCommand.some((t) => t.roles.includes(req.role))) {
    throw new TransitionError('forbidden_role', `role ${req.role} may not ${req.command}`);
  }
  const match = ofCommand.find((t) => t.from.includes(req.state));
  if (!match) throw new TransitionError('illegal_state', `cannot ${req.command} while ${req.state}`);
  if (!match.roles.includes(req.role)) {
    throw new TransitionError('forbidden_role', `role ${req.role} may not ${req.command} while ${req.state}`);
  }
  const missing = match.preconditions.filter((p) => !req.satisfied.has(p));
  if (missing.length > 0) throw new TransitionError('precondition_failed', `${req.command} requires ${missing.join(', ')}`);

  if (match.to === '@previous') {
    if (req.previous === null) throw new TransitionError('precondition_failed', `${req.command} has no recorded state to return to`);
    return { to: req.previous, previous: null, event: match.event, effects: match.effects };
  }
  return {
    to: match.to,
    previous: match.effects.includes('record_previous_state') ? req.state : req.previous,
    event: match.event,
    effects: match.effects,
  };
}
