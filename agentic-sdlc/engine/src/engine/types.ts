import type { RequirementPromise } from '../results/promises.ts';
import type { Scope } from './scope.ts';
import { z } from 'zod';
import type { Recommendation, Selection } from '../architecture/catalogue.ts';
import type { ServiceChoice, ServiceFit } from '../catalogue/fit.ts';
import { GateDecision, OracleProfileRef } from '../contracts/index.ts';
import type { SharedUse } from '../oracle/structure.ts';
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
/**
 * Every phase there is, in order. Only a brownfield iteration has `discovery`. `service_fit` and `service_check` need
 * services to compare with: the first looks at the request, the second at the written requirements. G1 comes after both.
 */
export const ALL_PHASES = ['service_fit', 'discovery', 'requirements', 'service_check', ...PHASES.slice(1)] as const;
export type PhaseName = 'service_fit' | 'discovery' | 'service_check' | (typeof PHASES)[number];
export function phasesOf(flow: IterationDoc['flow'], compares = false): readonly PhaseName[] {
  return ALL_PHASES.filter((p) => (p === 'service_fit' || p === 'service_check' ? compares : p === 'discovery' ? flow === 'brownfield' : true));
}
/** The phases an iteration has. Settled when it is created, except that extending existing code adds its discovery. */
export const stagesOf = (doc: Pick<IterationDoc, 'phases'>): readonly PhaseName[] => ALL_PHASES.filter((p) => p in doc.phases);

/** G0 is the baseline approval of a brownfield iteration. */
export type GateId = 'G0' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5';
export const GATE_AFTER: Partial<Record<PhaseName, GateId>> = {
  discovery: 'G0', requirements: 'G1', clarify_apply: 'G2', architecture_design: 'G3', planning: 'G4', verification: 'G5',
};

/** The gate that opens after a phase. Requirements that are compared with the services are reviewed together with that. */
export function gateAfter(doc: Pick<IterationDoc, 'phases'>, phase: PhaseName): GateId | undefined {
  const compared = 'service_check' in doc.phases;
  return phase === 'service_check' ? 'G1' : phase === 'requirements' && compared ? undefined : GATE_AFTER[phase];
}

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
  /** The files a person approved, each with its hash. Approvals from before this was kept have none. */
  artifact_hashes?: Record<string, string>;
  /** Guideline path -> hash, as they were when a person approved this gate. */
  guideline_hashes?: Record<string, string>;
  /** The tables that were there before, and whose change was approved with it. */
  tables?: string[];
}

/** One reading of the tables of an existing schema. The structure itself is in the file. */
export interface TablesReading {
  schema: string;
  path: string;
  sha256: string;
  fingerprint: string;
  names: string[];
  read_at: string;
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

export type ServiceDecision = ServiceChoice & { actor_id: string; timestamp: string };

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
  /** Which parts are built, and whether data is kept. Absent until the requirements are written, unless a person chose it. */
  scope?: Scope;
  /** What each requirement promises, as the requirements document shows it. Absent in iterations from before this was asked. */
  promises?: RequirementPromise[];
  /** The checks and the code of the last verification. Results about anything else are history. */
  verified?: { checks_sha: string; code: string };
  /** The built page of the last verification that passed. Its files stay on the computer that built it. */
  page?: { commit: string; problem: string | null };
  /** What a stage found wrong with something approved before it. Its gate cannot be approved while this stands. */
  correction?: { gate: GateId; target_phase: 'requirements'; comment: string } | null;
  /** What the architect advised about the service the work belongs in, and what a person decided. */
  service?: {
    /** The latest advice. */
    recommendation: ServiceFit;
    decision: ServiceDecision | null;
    /** The first look, before there were requirements. */
    first?: ServiceFit;
    /** What the first look could not tell, answered by a person before the requirements are written. */
    questions?: Question[];
    /** From before this was decided once, at G1: the decision that the check disagreed with. */
    earlier?: ServiceDecision;
    /** Existing code is extended, so its baseline was added to this iteration. */
    adds_baseline?: boolean;
  };
  /** The service a person named when the iteration was created. The architect may still advise otherwise. */
  preferred_service?: string;
  /** There was no service to compare with when it was created. */
  first_service?: boolean;
  /** Present on defect fixes. */
  defect?: DefectReport;
  impact?: Impact | null;
  /** Present on brownfield iterations once discovery has run. */
  baseline?: { database: 'oracle' | 'none' | 'other' | 'unknown'; migrations?: string | null | undefined; /** Only when the requirements were approved before the baseline. */ requirements?: { affected: boolean; rationale: string } | undefined } | null;
  /** The approved architecture a defect fix keeps, when its own architecture stage was left out. */
  inherited_architecture?: { iteration_id: string; backend?: Selection['backend']; frontend?: Selection['frontend'] } | null;
  state: IterationState;
  previous_state: IterationState | null;
  revision: number;
  waiting_for: 'questions' | 'architecture_questions' | 'architecture_selection' | 'service_questions' | 'service_decision' | 'existing_tables' | 'build_setup' | null;
  /** Work on data that exists already: its tables, as they were read last and as a person approved them. */
  tables?: {
    shared: SharedUse;
    found: TablesReading | null;
    approved: (TablesReading & { actor_id: string; timestamp: string }) | null;
  };
  /** What the approved design, or the plan of work without one, changes in tables that were there before. */
  table_changes?: { phase: 'architecture_design' | 'planning'; changes: { table: string; change: string; why: string }[] } | null;
  /** Live iterations: whether what the build needs was in place. It is about this computer, so it is not part of a package. */
  setup?: {
    /** The generation of the implementation that may begin. Another one is looked at again. */
    ready_for: number | null;
    /** Something was missing at least once, so a person was asked. */
    asked: boolean;
  };
  /** Only the phases this iteration has: see `stagesOf`. */
  phases: Record<PhaseName, PhaseRecord>;
  passes: { used: number; max: number; current_counted: boolean };
  /** What failed in each pass, to notice when it comes back. Emptied when a person changes the course. */
  failed_passes?: { pass: number; keys: string[] }[];
  /** The earlier pass whose failures have all come back in the last one. */
  repeats_pass?: number | null;
  gate: { id: GateId; opened_at: string; artifact_hashes: Record<string, string>; guideline_hashes?: Record<string, string> } | null;
  gates: Partial<Record<GateId, GateRecord>>;
  reapproval?: { gates: { id: GateId; changed: string[]; hashes: Record<string, string> }[] } | null;
  overrides?: Override[];
  questions: { items: Question[] } | null;
  /** What the architect had to know before recommending anything. Asked once: the second assessment works with the answers. */
  architecture_questions?: Question[] | null;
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
  /** The service it is about, if that is known already. For a defect that settles it. */
  service_id: text.optional(),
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
  if (input.builds === 'frontend' && input.service_id) ctx.addIssue({ code: 'custom', path: ['service_id'], message: 'work on the frontend only changes no service' });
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
  /** A person's own judgement of a requirement, at the last review. */
  z.strictObject({ type: z.literal('set_result'), requirement_id: text, value: z.enum(['shown', 'failed', 'unknown']), note: text.max(1000) }),
  z.strictObject({ type: z.literal('answer'), question_id: text, answer: text }),
  z.strictObject({ type: z.literal('defer'), question_id: text, reason: text }),
  z.strictObject({ type: z.literal('select_architecture'), selection: z.unknown() }),
  z.strictObject({ type: z.literal('decide_service'), decision: z.unknown() }),
  /** Everything the build needs is in place, and it may begin. It is looked at once more before anything is spent. */
  z.strictObject({ type: z.literal('start_build') }),
  /** The tables that were read last are right. With `redesign`, the design is made again for them. */
  z.strictObject({ type: z.literal('approve_tables'), fingerprint: text, redesign: z.boolean().optional() }),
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
