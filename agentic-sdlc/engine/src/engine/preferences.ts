/**
 * Settings an owner can change while the service runs, and the same values chosen again when an iteration starts.
 * policy.yaml sets the ceilings; nothing here can go past them, and the gate rules stay in policy.yaml.
 */
import { z } from 'zod';

export interface Preferences {
  /** Approval of a gate waits until every document it covers has been read. */
  require_documents_viewed: boolean;
  /** What an iteration may spend before a person is asked. */
  iteration_budget_usd: number;
  /** Unattended implementation passes. */
  max_implementation_passes: number;
  /** Attempts at a phase that fails. */
  max_job_attempts: number;
}

/** The most attempts at a failing phase the policy loader accepts. */
export const MAX_ATTEMPTS_ALLOWED = 10;

export const BUDGET_BOUNDS = { min: 0.5, max: 1000 } as const;

/** The ceilings policy.yaml sets for the two counts. */
export interface Ceilings {
  max_implementation_passes: number;
  max_job_attempts: number;
}

/** The schema for a set of values, within the ceilings. Every field is optional: only what is named changes. */
export function valuesSchema(ceilings: Ceilings) {
  return z.strictObject({
    require_documents_viewed: z.boolean(),
    iteration_budget_usd: z.number().min(BUDGET_BOUNDS.min).max(BUDGET_BOUNDS.max),
    max_implementation_passes: z.int().min(1).max(ceilings.max_implementation_passes),
    max_job_attempts: z.int().min(1).max(ceilings.max_job_attempts),
  }).partial();
}

/** What each number setting may be, for screens that offer it. */
export interface SettingBounds {
  iteration_budget_usd: { min: number; max: number };
  max_implementation_passes: { min: number; max: number };
  max_job_attempts: { min: number; max: number };
}

export interface GateViews {
  /** Whether approval waits for the documents to be read. */
  required: boolean;
  gate: string | null;
  documents: { path: string; viewed: boolean }[];
}
