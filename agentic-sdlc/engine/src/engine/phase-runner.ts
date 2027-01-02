/**
 * The seam between the engine and whatever does the work of a phase in a live iteration.
 *
 * The engine decides when a phase runs, persists what it returns and moves state. A runner
 * only produces output, and that output is validated here before any of it is kept.
 */
import { z } from 'zod';
import type { Recommendation } from '../architecture/catalogue.ts';
import { ServiceFit, type CatalogueContext } from '../catalogue/fit.ts';
import { RequirementPromise } from '../results/promises.ts';
import { RequirementResult } from '../results/results.ts';
import type { IterationDoc, PhaseName } from './types.ts';

/** Records the agent runs of a phase and refuses to start one once the iteration's spending limit is reached. */
export interface AgentRuns {
  track<T>(label: string, run: (onCost: (usd: number) => void, budgetUsd: number) => Promise<T>): Promise<T>;
}

export interface PhaseContext {
  /** A snapshot taken when the attempt started. Changing it changes nothing. */
  doc: IterationDoc;
  phase: PhaseName;
  generation: number;
  /** Current content of the documents produced by earlier phases. */
  inputs: Partial<Record<PhaseName, string>>;
  /** What the previous verification found wrong, when this pass exists to fix that. */
  findings: string | null;
  signal: AbortSignal;
  agents?: AgentRuns;
  /** The services that exist, for the stages in which the architect decides about them. */
  catalogue?: CatalogueContext;
  /** The tables of the existing schema, as a person approved them. */
  tables?: string;
}

const text = z.string().trim().min(1);
const Option = z.strictObject({ id: text, label: text, fits: text, tradeoff: text });
const Organization = z.strictObject({
  recommended: text, rationale: text, evidence: z.array(text), options: z.array(Option).min(1), dependency_rules: z.array(text),
});

export const RecommendationSchema: z.ZodType<Recommendation, Recommendation> = z.strictObject({
  simulated: z.boolean(),
  requirements_revision: text,
  missing_information: z.array(text),
  backend: Organization.optional(),
  topology: z.strictObject({ recommended: text, rationale: text, options: z.array(Option).min(1) }).optional(),
  patterns: z.strictObject({ recommended: z.array(text), options: z.array(Option) }).optional(),
  frontend: Organization.optional(),
});

const Assessed = z.strictObject({ affected: z.boolean(), rationale: text });
export const ImpactSchema = z.strictObject({ specification: Assessed, architecture: Assessed });

export const PhaseOutputSchema = z.strictObject({
  /** The architect's advice on which service the work belongs in. */
  service_fit: ServiceFit.optional(),
  /** Merge: whether the backend changed, and the API contracts its merged code holds. Absent when that was not looked at. */
  delivered: z.strictObject({ backend: z.boolean(), contracts: z.array(z.strictObject({ path: text, text: z.string() })) }).optional(),
  /** Discovery of a brownfield iteration: the facts the engine itself acts on. */
  baseline: z.strictObject({ database: z.enum(['oracle', 'none', 'other', 'unknown']), requirements: Assessed.optional(), migrations: text.nullable().optional() }).optional(),
  /** Requirements: which parts have to be built, whether data is kept, and the requirement that causes each. */
  scope: z.strictObject({
    builds: z.enum(['both', 'backend', 'frontend']), reason: text,
    because: z.strictObject({ backend: text.optional(), frontend: text.optional() }).optional(),
    data: z.strictObject({ need: z.enum(['none', 'new', 'existing']), because: z.string() }).optional(),
  }).optional(),
  /** A later stage found that something approved earlier cannot be right. The gate after it can then only go back. */
  correction: z.strictObject({ target_phase: z.literal('requirements'), comment: text }).optional(),
  /** What the design, or the plan of work without one, changes in the database. New tables may be named too. */
  table_changes: z.array(z.strictObject({ table: text, change: text, why: text })).optional(),
  /** Requirements: what each one promises, and how a person would notice that it is broken. */
  promises: z.array(RequirementPromise).optional(),
  /** Verification: a result for each promise, also when it did not pass, and what those results are about. */
  results: z.strictObject({ checks_sha: text, code: text, requirements: z.array(RequirementResult) }).optional(),
  /** Verification that passed: the commit whose built page was kept for a person to open, or why there is none. */
  page: z.strictObject({ commit: text, problem: text.nullable() }).optional(),
  /** Requirements of a defect fix: which later stages the defect touches. */
  impact: ImpactSchema.optional(),
  /** The document a person will read and approve. Kept exactly as produced, so it is not trimmed. */
  content: z.string().refine((value) => value.trim().length > 0, 'the document is empty'),
  questions: z.array(z.strictObject({ id: text, question: text, context: z.string(), options: z.array(text), recommended: text })).optional(),
  recommendation: RecommendationSchema.optional(),
  verification: z.strictObject({
    passed: z.boolean(), findings: z.string(),
    /** What failed, without what differs from run to run. Compared with earlier passes. */
    failed: z.array(z.string()).optional(),
  }).optional(),
});
export type PhaseOutput = z.input<typeof PhaseOutputSchema>;

export interface PhaseRunner {
  run(context: PhaseContext): Promise<PhaseOutput>;
}

/** Thrown by a runner for a problem that retrying will not solve. The iteration blocks at once. */
export class PhaseBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhaseBlockedError';
  }
}

/** What each phase must return in addition to its document. */
const REQUIRED: Partial<Record<PhaseName, 'questions' | 'recommendation' | 'verification' | 'baseline' | 'service_fit'>> = {
  service_fit: 'service_fit',
  service_check: 'service_fit',
  discovery: 'baseline',
  specify: 'questions',
  architecture_assess: 'recommendation',
  verification: 'verification',
};

export function parsePhaseOutput(phase: PhaseName, value: unknown): z.output<typeof PhaseOutputSchema> {
  const parsed = PhaseOutputSchema.safeParse(value);
  if (!parsed.success) throw new Error(`the ${phase} output is not valid: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const required = REQUIRED[phase];
  if (required && parsed.data[required] === undefined) throw new Error(`the ${phase} output has no ${required}`);
  return parsed.data;
}
