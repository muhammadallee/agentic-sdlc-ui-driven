import type { Scope } from './scope.ts';
import { z } from 'zod';
import type { Recommendation, Selection } from '../architecture/catalogue.ts';
import { GateDecision, OracleProfileRef } from '../contracts/index.ts';
import type { OracleCheck } from '../oracle/readiness.ts';
import type { Preferences } from './preferences.ts';
import type { IterationState, PhaseState, Role } from '../state/states.ts';

export interface Actor {
  id: string;
  role: Role;
}

export const PHASES = [
  'requirements', 'specify', 'clarify_apply', 'architecture_assess', 'architecture_design',
  'planning', 'implementation', 'verification', 'merge',
] as const;
/** Every phase there is. Only a brownfield iteration has `discovery`. */
export const ALL_PHASES = ['discovery', ...PHASES] as const;
export type PhaseName = (typeof ALL_PHASES)[number];
export function phasesOf(flow: IterationDoc['flow']): readonly PhaseName[] {
  return flow === 'brownfield' ? ALL_PHASES : PHASES;
}

/** G0 is the baseline approval of a brownfield iteration. */
export type GateId = 'G0' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5';
export const GATE_AFTER: Partial<Record<PhaseName, GateId>> = {
  discovery: 'G0', requirements: 'G1', clarify_apply: 'G2', architecture_design: 'G3', planning: 'G4', verification: 'G5',
};

export interface PhaseRecord {
  status: PhaseState;
  generation: number;
  error_class: 'infrastructure' | 'interrupted' | 'verification_failed' | 'needs_person' | null;
  error: string | null;
}

/** Whether a defect touches what a stage decides, and why the assessor thinks so. */
export interface Impact {
  specification: { affected: boolean; rationale: string };
  architecture: { affected: boolean; rationale: string };
}

export interface DefectReport {
  id: string;
  reproduction: string;
  expected: string;
}

export interface GateRecord {
  /** NOT_APPLICABLE: a person confirmed at G1 that a defect fix does not need this stage. */
  status: 'APPROVED' | 'SKIPPED' | 'NOT_APPLICABLE';
  actor_id: string;
  actor_role: Role;
  timestamp: string;
  comment: string | null;
  rationale?: string;
  risk?: string;
  compensating_control?: string;
  /** Guideline path -> hash, as they were when a person approved this gate. */
  guideline_hashes?: Record<string, string>;
}

/** A Fix instruction from an accountable person. It outranks guidelines, so it is kept. */
export interface Override {
  /** The gate it was asked for at. Absent for an answer given when unblocking. */
  gate?: GateId;
  target_phase: PhaseName;
  comment: string;
  actor_id: string;
  actor_role: Role;
  timestamp: string;
}

export interface Question {
  id: string;
  question: string;
  context: string;
  options: string[];
  recommended: string;
  answer: { text: string; actor_id: string; timestamp: string } | null;
}

export interface IterationDoc {
  id: string;
  workspace_id: string;
  title: string;
  flow: 'feature' | 'defect_fix' | 'brownfield';
  /** Live iterations use models and tools. Older stored iterations have no mode and are simulated. */
  mode: 'simulated' | 'live';
  /** What the last verification found wrong, for the next implementation pass. */
  findings?: string | null;
  requirements: string;
  /** The existing source a brownfield iteration started from, without its address: the document travels between computers. */
  source?: { name: string; role: 'backend' | 'frontend'; base: string; commit: string; files: number; languages: string[]; build: string[] };
  /** Which parts are built. Absent until the requirements are written, unless a person chose it. */
  scope?: Scope;
  /** Present on defect fixes. */
  defect?: DefectReport;
  impact?: Impact | null;
  /** Present on brownfield iterations once discovery has run. */
  baseline?: { database: 'oracle' | 'none' | 'other' | 'unknown' } | null;
  /** The approved architecture a defect fix keeps, when its own architecture stage was left out. */
  inherited_architecture?: { iteration_id: string; backend?: Selection['backend']; frontend?: Selection['frontend'] } | null;
  state: IterationState;
  previous_state: IterationState | null;
  revision: number;
  waiting_for: 'questions' | 'architecture_selection' | null;
  phases: Record<PhaseName, PhaseRecord>;
  passes: { used: number; max: number; current_counted: boolean };
  gate: { id: GateId; opened_at: string; artifact_hashes: Record<string, string>; guideline_hashes?: Record<string, string> } | null;
  gates: Partial<Record<GateId, GateRecord>>;
  reapproval?: { gates: { id: GateId; changed: string[]; hashes: Record<string, string> }[] } | null;
  overrides?: Override[];
  questions: { items: Question[] } | null;
  architecture: {
    recommendation: Recommendation;
    selection: (Selection & { actor_id: string; timestamp: string }) | null;
  } | null;
  artifacts: Partial<Record<PhaseName, { path: string; sha256: string }>>;
  fix: { gate: GateId; target_phase: PhaseName; comment: string } | null;
  blocker: string | null;
  policy_hash: string;
  /** Set while the iteration belongs to another computer, after it was exported from this one. */
  handed_off_at?: string | null;
  /** The limits and review rule this iteration started with: the global values, with any it was started with instead. */
  settings?: Preferences;
  /** What people have added to this iteration's spending limit. */
  budget_extra_usd?: number;
  simulation: { verify_failures: number };
  created_at: string;
  updated_at: string;
}

const text = z.string().trim().min(1);

export const CreateWorkspaceInput = z.strictObject({
  name: text.max(120),
  oracle_profile: OracleProfileRef.nullish(),
});
export interface Workspace {
  id: string;
  name: string;
  oracle_profile: z.infer<typeof OracleProfileRef> | null;
  /** The last run of the Oracle check. Not part of a handoff: it is about this computer's access. */
  oracle_check?: OracleCheck | null;
  created_at: string;
}

export const CreateIterationInput = z.strictObject({
  workspace_id: text,
  title: text.max(200),
  flow: z.enum(['feature', 'defect_fix', 'brownfield']),
  requirements: text,
  /** Left out to have it decided from the requirements. */
  builds: z.enum(['both', 'backend', 'frontend']).optional(),
  defect: z.strictObject({ id: text.max(120), reproduction: text, expected: text }).optional(),
  mode: z.enum(['simulated', 'live']).default('simulated'),
  simulation: z.strictObject({ verify_failures: z.int().nonnegative().default(0) }).default({ verify_failures: 0 }),
  /** Values for this iteration that differ from the global ones. Checked against the policy ceilings when it is created. */
  limits: z.strictObject({
    require_documents_viewed: z.boolean(), iteration_budget_usd: z.number(), max_implementation_passes: z.number(), max_job_attempts: z.number(),
    agent_model: z.string(), agent_call_budget_usd: z.number(), agent_call_timeout_minutes: z.number(), pipeline_wait_minutes: z.number(),
  }).partial().optional(),
}).superRefine((input, ctx) => {
  if (input.flow === 'defect_fix' && !input.defect) ctx.addIssue({ code: 'custom', path: ['defect'], message: 'a fix needs the defect ID, how to reproduce it and the expected behaviour' });
  if (input.flow !== 'defect_fix' && input.defect) ctx.addIssue({ code: 'custom', path: ['defect'], message: 'defect details belong to a fix' });
});

export const Command = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('start') }),
  z.strictObject({ type: z.literal('pause') }),
  z.strictObject({ type: z.literal('resume') }),
  z.strictObject({ type: z.literal('cancel') }),
  // The note is a person's answer to whatever stopped the iteration. It goes to the phase that runs next.
  z.strictObject({ type: z.literal('unblock'), note: text.max(4000).optional() }),
  z.strictObject({ type: z.literal('reapprove') }),
  z.strictObject({ type: z.literal('capture_fix') }),
  z.strictObject({ type: z.literal('authorize_new_run') }),
  z.strictObject({ type: z.literal('raise_budget'), amount_usd: z.number().positive().max(10_000) }),
  z.strictObject({ type: z.literal('answer'), question_id: text, answer: text }),
  z.strictObject({ type: z.literal('defer'), question_id: text, reason: text }),
  z.strictObject({ type: z.literal('select_architecture'), selection: z.unknown() }),
  z.strictObject({ type: z.literal('decide_gate'), gate_id: z.enum(['G0', 'G1', 'G2', 'G3', 'G4', 'G5']), decision: GateDecision }),
]);
export type Command = z.input<typeof Command>;

export interface Accepted {
  job_id: string;
  iteration_id: string;
  revision: number;
}

export interface EngineEvent {
  schema_version: 1;
  id: number;
  type: string;
  occurred_at: string;
  workspace_id: string;
  iteration_id: string | null;
  actor: Actor;
  revision: number;
  simulated: boolean;
  data: Record<string, unknown>;
}
