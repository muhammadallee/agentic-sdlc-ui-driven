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
  /** Which Claude model the agents of an iteration use. */
  agent_model: string;
  /** What one agent run may spend. */
  agent_call_budget_usd: number;
  /** How long one agent run may take. */
  agent_call_timeout_minutes: number;
  /** How long the merge phase waits for CI on the merged commit before asking a person to unblock. */
  pipeline_wait_minutes: number;
}

/** The models offered. A model the service was started with is accepted too. */
export const USUAL_MODELS = ['haiku', 'sonnet', 'opus'] as const;
export const AGENT_BOUNDS = { call_budget_usd: { min: 0.1, max: 50 }, call_timeout_minutes: { min: 1, max: 120 }, pipeline_wait_minutes: { min: 0, max: 30 } } as const;

/** The most attempts at a failing phase the policy loader accepts. */
export const MAX_ATTEMPTS_ALLOWED = 10;

export const BUDGET_BOUNDS = { min: 0.5, max: 1000 } as const;

/** The ceilings policy.yaml sets for the two counts. */
export interface Ceilings {
  max_implementation_passes: number;
  max_job_attempts: number;
}

/** The schema for a set of values, within the ceilings. Every field is optional: only what is named changes. */
export function valuesSchema(ceilings: Ceilings, models: readonly string[] = USUAL_MODELS) {
  return z.strictObject({
    require_documents_viewed: z.boolean(),
    iteration_budget_usd: z.number().min(BUDGET_BOUNDS.min).max(BUDGET_BOUNDS.max),
    max_implementation_passes: z.int().min(1).max(ceilings.max_implementation_passes),
    max_job_attempts: z.int().min(1).max(ceilings.max_job_attempts),
    agent_model: z.string().refine((m) => models.includes(m), { message: `must be one of ${models.join(', ')}` }),
    agent_call_budget_usd: z.number().min(AGENT_BOUNDS.call_budget_usd.min).max(AGENT_BOUNDS.call_budget_usd.max),
    agent_call_timeout_minutes: z.number().min(AGENT_BOUNDS.call_timeout_minutes.min).max(AGENT_BOUNDS.call_timeout_minutes.max),
    pipeline_wait_minutes: z.number().min(AGENT_BOUNDS.pipeline_wait_minutes.min).max(AGENT_BOUNDS.pipeline_wait_minutes.max),
  }).partial();
}

/** What each number setting may be, for screens that offer it. */
export interface SettingBounds {
  iteration_budget_usd: { min: number; max: number };
  max_implementation_passes: { min: number; max: number };
  max_job_attempts: { min: number; max: number };
  agent_models: string[];
  agent_call_budget_usd: { min: number; max: number };
  agent_call_timeout_minutes: { min: number; max: number };
  pipeline_wait_minutes: { min: number; max: number };
}

export interface GateViews {
  /** Whether approval waits for the documents to be read. */
  required: boolean;
  gate: string | null;
  documents: { path: string; viewed: boolean }[];
}
