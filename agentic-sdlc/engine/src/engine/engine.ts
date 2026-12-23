/**
 * The engine: owns the journal, applies commands from people, and advances simulated work.
 *
 * Every change to an iteration happens inside one SQLite transaction together with its events.
 * What to do next is derived from the persisted document (`nextAction`), so a restart needs no
 * in-memory state to carry on.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { forExistingSystem, onlyFor, simulatedRecommendation, validateSelection } from '../architecture/catalogue.ts';
import { MutationEnvelope, OracleProfileRef } from '../contracts/index.ts';
import { ORACLE_URL } from '../contracts/oracle-url.ts';
import { ConnectionsPatch, SharedGitLab, SharedOracle, WorkspaceDatabase, type Connections } from './connections.ts';
import { inspectSource, readContract, readSources, repositoryName, SourceInput, withoutCredential, writeSource, writtenRemote, type SourceReport, type Sources } from '../live/source.ts';
import { parsePlanBlock } from '../live/work-packages.ts';
import { rolesOf, scopeFromText } from './scope.ts';
import { hasSimulatedCode, simulatedArtifact, simulatedChanges, simulatedFiles, simulatedServices, statements } from './simulation.ts';
import { buildPackage, openPackage } from '../portable/package.ts';
import { workspaceGitLab, type GitLabOptions, type WorkspaceGitLab } from '../gitlab/service.ts';
import { parseBaseUrl } from '../gitlab/client.ts';
import { loadGuidelines, STAGES, stagesFor } from '../guidelines/guidelines.ts';
import { openJournal, type Db } from '../journal/db.ts';
import { oracleReadiness, type OracleReadiness } from '../oracle/readiness.ts';
import { AGENT_BOUNDS, BUDGET_BOUNDS, MAX_ATTEMPTS_ALLOWED, USUAL_MODELS, valuesSchema, type GateViews, type Preferences, type SettingBounds } from './preferences.ts';
import { writeFileAtomic } from '../platform/atomic-write.ts';
import { resolveInside } from '../platform/paths.ts';
import { parsePolicy, type Policy } from '../policy/policy.ts';
import { portability, type CodeBundles, type HandoffBundle, type JournalRows, type Portability } from '../portable/handoff.ts';
import { releaseService, type ReleaseService } from '../release/service.ts';
import { parseReviewedHeads } from '../release/reviewed-heads.ts';
import { releaseConnector, releaseProfileReader } from '../release/workspace.ts';
import type { RepositoryChange } from '../live/changes.ts';
import type { ManualFixImport, ManualFixRepository } from '../live/manual-fix.ts';
import { resolveTransition, TransitionError } from '../state/machine.ts';
import type { Role } from '../state/states.ts';
import { iterationTransitions, phaseTransitions } from '../state/transitions.ts';
import { EngineError } from './errors.ts';
import { parseDrafts, renderDrafts } from '../catalogue/drafts.ts';
import { decideService, simulatedFit, stillStands, type CatalogueContext, type ServiceChoice, type ServiceFit } from '../catalogue/fit.ts';
import { parseContract, type OpenApi } from '../catalogue/openapi.ts';
import { holdsExistingCode, repositoryKey, serviceCatalogue, type NewContract, type Service, type ServiceDetail, type ServiceView } from '../catalogue/store.ts';
import { parsePhaseOutput, PhaseBlockedError, type AgentRuns, type PhaseRunner } from './phase-runner.ts';
import {
  ALL_PHASES, Command, CreateIterationInput, CreateWorkspaceInput, GATE_AFTER, phasesOf, stagesOf,
  type Accepted, type Actor, type EngineEvent, type GateId, type Impact, type IterationDoc, type PhaseName,
  type PhaseRecord, type Question, type Workspace,
} from './types.ts';

type Awaitable = void | Promise<void>;

export interface EngineOptions {
  dataDir: string;
  policyPath?: string;
  guidelinesDir?: string;
  gitlab?: GitLabOptions;
  /** Does the work of live iterations. Without it only simulated iterations can run. */
  liveRunner?: PhaseRunner;
  /** What a live iteration changed in each repository, for a person reviewing it. Read only. */
  changes?: (workspaceId: string, iterationId: string) => Promise<RepositoryChange[]>;
  /** Fixing the code by hand on the remote: where the branches stand, putting the branch there, bringing commits back. */
  manualFix?: {
    status: (workspaceId: string, iterationId: string) => Promise<ManualFixRepository[]>;
    publish: (workspaceId: string, iterationId: string) => Promise<ManualFixRepository[]>;
    importRemote: (workspaceId: string, iterationId: string) => Promise<ManualFixImport[]>;
  };
  /** Tests the Oracle database of a workspace. Without it, readiness can never become READY. */
  oracleCheck?: (workspaceId: string, profile: NonNullable<Workspace['oracle_profile']>) => Promise<{ passed: boolean; detail: string }>;
  /** Moves iterations between computers. Without it, handoffs are not offered. */
  portable?: Portability;
  /** Makes this computer the writer of a workspace before a release touches it. Without it, nothing can be released. */
  claimWriter?: (workspaceId: string) => Promise<void>;
  /** How much the agents of one iteration may spend before a person is asked. */
  iterationBudgetUsd?: number;
  /** How the agent was configured when the service started: the defaults of the settings that govern it. */
  agentDefaults?: { model: string; call_budget_usd: number; call_timeout_minutes: number };
  /** Artificial duration of each simulated phase, so a person can watch the UI move. */
  phaseDelayMs?: number;
  /** Fault-injection points for tests. */
  hooks?: {
    beforeSideEffect?: (phase: PhaseName) => Awaitable;
    afterSideEffect?: (phase: PhaseName) => Awaitable;
  };
}

export interface ArtifactVersion {
  phase: PhaseName;
  generation: number;
  path: string;
  /** Whether this is the version the iteration currently stands on. */
  current: boolean;
}

export interface AgentRunRecord {
  id: string;
  phase: PhaseName;
  label: string;
  status: 'running' | 'succeeded' | 'failed' | 'interrupted';
  cost_usd: number;
  error: string | null;
  started_at: string;
  ended_at: string | null;
}

export interface IterationWork {
  budget: { limit_usd: number; spent_usd: number; reserved_usd?: number };
  runs: AgentRunRecord[];
  /** Finished attempts at phases, including the ones that failed or were interrupted. */
  attempts: JournalRows['jobs'];
  /** The work packages of the current plan, so that a run can be shown under the repository it works on. */
  packages: { id: string; title: string; repository: 'backend' | 'frontend' }[];
}

export interface Engine {
  /** What governs this engine: its spending limit and the guideline files it loads, by hash. */
  settings(): { iteration_budget_usd: number; bounds: SettingBounds; guidelines: { path: string; sha256: string }[] };
  /** What the agents of an iteration have done and spent. */
  work(iterationId: string): IterationWork;
  /** The files and lines an iteration changed. A simulated one has a small example. */
  changes(iterationId: string): Promise<RepositoryChange[]>;
  /** Where each repository's iteration branch stands against the remote. Empty without live mode. */
  /** Settings an owner can change while the service runs. Immutable controls are not among them. */
  preferences(): Preferences;
  setPreferences(actor: Actor, patch: Partial<Preferences>): Preferences;
  /** Which documents of the open gate have been read, and whether approval waits for it. */
  gateViews(iterationId: string): GateViews;
  /** Records that a person has read a document of the open gate. */
  recordGateView(actor: Actor, iterationId: string, path: string): void;
  /** The GitLab server and the Oracle database all workspaces share. */
  connections(): Connections;
  /** Owner only. A changed database applies to every workspace that has one, and each needs its check again. */
  setConnections(actor: Actor, patch: unknown): Connections;
  /** The existing source a workspace works on, where a person has pointed at it. */
  sources(workspaceId: string): Sources;
  /** Looks at a folder with a clone from GitLab and keeps it as the existing source of the workspace. Owner or operator. */
  linkSource(actor: Actor, workspaceId: string, input: unknown): Promise<SourceReport>;
  /** Every service that was built or pointed at, over all workspaces. */
  services(): ServiceView[];
  service(id: string): ServiceDetail;
  /** One version of a service's API contract, or the latest. */
  serviceContract(id: string, version?: number): OpenApi;
  /** Corrects what the catalogue says about a service. Owner or operator. */
  editService(actor: Actor, id: string, input: unknown): ServiceDetail;
  /** Gives a workspace its schema and credential on the shared database. Owner or operator. */
  linkWorkspaceDatabase(actor: Actor, workspaceId: string, input: unknown): OracleReadiness;
  /** The documents and code of an iteration as one zip. */
  exportPackage(actor: Actor, iterationId: string): Promise<{ name: string; bytes: Uint8Array }>;
  /** Links the Oracle database of a workspace, or replaces it. Earlier check results stop counting. Owner or operator. */
  linkOracleProfile(actor: Actor, workspaceId: string, input: unknown): OracleReadiness;
  /** Runs the workspace's Oracle check and records the result. Owner or operator. */
  runOracleCheck(actor: Actor, workspaceId: string): Promise<OracleReadiness>;
  manualFixStatus(iterationId: string): Promise<ManualFixRepository[]>;
  /** Puts the iteration branch on the remote so it can be edited there. Only while a manual fix is awaited. */
  publishManualFix(actor: Actor, iterationId: string): Promise<ManualFixRepository[]>;
  /** Brings commits made on the remote branch into the copy on this computer. Fast-forward only. */
  importManualFix(actor: Actor, iterationId: string): Promise<ManualFixImport[]>;
  /** Publishes a paused or blocked iteration for another computer to continue. This computer stops working on it. */
  exportHandoff(actor: Actor, iterationId: string): Promise<HandoffBundle>;
  importHandoff(actor: Actor, value: unknown): Promise<{ iteration_id: string }>;
  /** Puts an iteration back as it was when its package was exported. No workspace or iteration is needed first. */
  importPackage(actor: Actor, bytes: Uint8Array): Promise<{ iteration_id: string }>;
  readonly gitlab: WorkspaceGitLab;
  /** Coordinated releases. They move only when `releases.tick()` is called: that is network work. */
  readonly releases: ReleaseService;
  /** Whether this engine can run live iterations. */
  readonly live: boolean;
  artifacts(iterationId: string): ArtifactVersion[];
  readArtifact(iterationId: string, phase: string, generation: number): string;
  createWorkspace(actor: Actor, input: unknown, meta: { idempotency_key: string }): Workspace;
  createIteration(actor: Actor, input: unknown, meta: { idempotency_key: string }): Accepted;
  execute(actor: Actor, iterationId: string, command: Command, meta: { idempotency_key: string; expected_revision: number }): Accepted;
  getIteration(id: string): IterationDoc;
  listIterations(): IterationDoc[];
  listWorkspaces(): Workspace[];
  readiness(workspaceId: string): OracleReadiness;
  events(after: number, limit?: number): EngineEvent[];
  onEvent(listener: (event: EngineEvent) => void): () => void;
  /**
   * Performs one unit of scheduled work. Resolves to false when nothing is eligible. It may be called
   * again before it has resolved: the second call works on a different iteration, never the same one.
   */
  step(): Promise<boolean>;
  runUntilIdle(): Promise<void>;
  readonly policy: Policy;
  close(): void;
}

const NO_LIVE_RUNNER = 'live mode is not available on this service';

type Produced = ReturnType<typeof parsePhaseOutput>;
type Outcome =
  | { path: string; sha256: string; side_effect: 'written' | 'reconciled'; output: Produced | null }
  | { error: string; needsPerson: boolean };

const ENGINE_ACTOR: Actor = { id: 'engine', role: 'engine' };

const simulatedImpact = (): Impact => ({
  specification: { affected: false, rationale: 'The specified behaviour is unchanged.' },
  architecture: { affected: false, rationale: 'No structure changes: the fix stays inside one component.' },
});
const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');
const now = (): string => new Date().toISOString();
const defaultPolicyPath = fileURLToPath(new URL('../../../policy.yaml', import.meta.url));

const defaultGuidelinesDir = fileURLToPath(new URL('../../../guidelines', import.meta.url));

/** The phases whose work each gate approves. */
const GATE_COVERS: Record<GateId, readonly PhaseName[]> = {
  G0: ['discovery'],
  G1: ['requirements'],
  G2: ['specify', 'clarify_apply'],
  G3: ['architecture_assess', 'architecture_design'],
  G4: ['planning'],
  G5: ['implementation', 'verification'],
};

type Reapproval = NonNullable<IterationDoc['reapproval']>;

type NextAction =
  | { kind: 'reapproval'; packet: Reapproval }
  | { kind: 'idle' }
  | { kind: 'run'; phase: PhaseName }
  | { kind: 'ask'; waitingFor: 'questions' | 'architecture_selection' | 'service_questions' | 'service_decision' }
  | { kind: 'no_service_check' }
  | { kind: 'open_gate'; gate: GateId }
  | { kind: 'begin_verification' }
  | { kind: 'verification_failed' }
  | { kind: 'fix_dispatch' }
  | { kind: 'finish' }
  | { kind: 'block'; reason: string };

function freshPhase(): PhaseRecord {
  return { status: 'PENDING', generation: 1, error_class: null, error: null };
}

function simulatedQuestions(doc: Pick<IterationDoc, 'scope'>): Question[] {
  // Who may see a record and how long it is kept are decided by a backend.
  if (!rolesOf(doc).includes('backend')) return [
    { id: 'Q1', question: 'Which screens must the page work on?', context: 'The requirements do not say whether people use it on a phone.', options: ['Phones and computers', 'Computers only'], recommended: 'Phones and computers', answer: null },
    { id: 'Q2', question: 'What does the page show before there is anything to list?', context: 'The requirements describe the page only once it has content.', options: ['A short text that says what to do first', 'An empty list'], recommended: 'A short text that says what to do first', answer: null },
  ];
  return [
    { id: 'Q1', question: 'Who can see a saved record?', context: 'The requirements do not say whether records are private to a user or shared.', options: ['Only the person who created it', 'Everyone in the same department', 'All signed-in users'], recommended: 'Only the person who created it', answer: null },
    { id: 'Q2', question: 'What happens when a record is deleted?', context: 'Deletion is required, but retention is not described.', options: ['Soft delete, keep for 30 days', 'Delete immediately'], recommended: 'Soft delete, keep for 30 days', answer: null },
  ];
}

/** States in which the engine goes on by itself. */
const WORKING: ReadonlySet<IterationDoc['state']> = new Set(['PROVISIONING', 'RUNNING', 'VERIFYING', 'FIX_REQUESTED', 'MR_OPEN', 'MERGING'] as const);

export function openEngine(options: EngineOptions): Engine {
  const policy = parsePolicy(readFileSync(options.policyPath ?? defaultPolicyPath, 'utf8'));
  const db: Db = openJournal(options.dataDir);
  const listeners = new Set<(event: EngineEvent) => void>();
  let pending: EngineEvent[] = [];
  let closed = false;
  /** Iteration id -> the controller of the phase attempt in progress. */
  const running = new Map<string, AbortController>();
  /** Workspaces with an export or import in progress. Nothing may start or change in them until it is done. */
  const handingOver = new Set<string>();
  const beingHandedOver = () => new EngineError('conflict', 'Work in this workspace is being handed over to or from another computer right now. Try again in a moment.');
  function assertNotHandedOver(workspaceId: string): void {
    if (handingOver.has(workspaceId)) throw beingHandedOver();
  }
  /** Workspace -> how often its Oracle database was changed since this service started. A check in progress compares it. */
  const oracleChanges = new Map<string, number>();
  /** Workspace -> how many release steps, manual fixes and Oracle checks are under way in it. A handoff waits for them. */
  const occupied = new Map<string, number>();
  async function whileOccupied<T>(workspaceId: string, work: () => Promise<T>): Promise<T> {
    assertNotHandedOver(workspaceId);
    occupied.set(workspaceId, (occupied.get(workspaceId) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const left = (occupied.get(workspaceId) ?? 1) - 1;
      if (left > 0) occupied.set(workspaceId, left);
      else occupied.delete(workspaceId);
    }
  }
  async function whileHandingOver<T>(workspaceId: string, work: () => Promise<T>): Promise<T> {
    assertNotHandedOver(workspaceId);
    // The other iterations of the workspace rely on its writer lease, which a handoff gives up or takes.
    const busy = [...running.keys()].find((id) => load(id).workspace_id === workspaceId);
    if (busy) throw new EngineError('conflict', `${busy} is working in the same workspace right now. Pause it and wait for it to stop, then try again.`);
    if (occupied.has(workspaceId)) throw new EngineError('conflict', 'A release, a manual fix or an Oracle check is running in this workspace right now. Wait for it to finish, then try again.');
    handingOver.add(workspaceId);
    try {
      return await work();
    } finally {
      handingOver.delete(workspaceId);
    }
  }

  const sql = {
    getIteration: db.prepare<[string], { doc: string }>('SELECT doc FROM iterations WHERE id = ?'),
    listIterations: db.prepare<[], { doc: string }>('SELECT doc FROM iterations ORDER BY id'),
    putIteration: db.prepare<[string, string]>('INSERT INTO iterations (id, doc) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc'),
    // By highest number, not by count: an imported iteration may have left a gap below it.
    lastIteration: db.prepare<[], { n: number | null }>('SELECT max(CAST(substr(id, 3) AS INTEGER)) AS n FROM iterations'),
    jobRows: db.prepare<[string], JournalRows['jobs'][number]>("SELECT id, phase, generation, status, error, started_at, ended_at FROM jobs WHERE iteration_id = ? AND status != 'running' ORDER BY rowid"),
    importJob: db.prepare<[string, string, string, number, string, string | null, string, string | null]>('INSERT OR IGNORE INTO jobs (id, iteration_id, phase, generation, status, error, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    importRun: db.prepare<[string, string, string, string, string, number, string | null, string, string | null]>('INSERT OR IGNORE INTO agent_runs (id, iteration_id, phase, label, status, cost_usd, error, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    getWorkspace: db.prepare<[string], { doc: string }>('SELECT doc FROM workspaces WHERE id = ?'),
    updateWorkspace: db.prepare<[string, string]>('UPDATE workspaces SET doc = ? WHERE id = ?'),
    getPreference: db.prepare<[string], { value: string }>('SELECT value FROM preferences WHERE key = ?'),
    putPreference: db.prepare<[string, string]>('INSERT INTO preferences (key, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value'),
    putView: db.prepare<[string, string, string, string, string]>('INSERT OR IGNORE INTO gate_views (iteration_id, path, sha256, actor_id, viewed_at) VALUES (?, ?, ?, ?, ?)'),
    viewsOf: db.prepare<[string], { path: string; sha256: string }>('SELECT DISTINCT path, sha256 FROM gate_views WHERE iteration_id = ?'),
    listWorkspaces: db.prepare<[], { doc: string }>('SELECT doc FROM workspaces ORDER BY rowid'),
    putWorkspace: db.prepare<[string, string]>('INSERT INTO workspaces (id, doc) VALUES (?, ?)'),
    addEvent: db.prepare<[string, string, string, string | null, string, string, number, number, string]>(
      'INSERT INTO events (type, occurred_at, workspace_id, iteration_id, actor_id, actor_role, revision, simulated, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ),
    events: db.prepare<[number, number], { id: number; type: string; occurred_at: string; workspace_id: string; iteration_id: string | null; actor_id: string; actor_role: Role; revision: number; simulated: number; data: string }>(
      'SELECT * FROM events WHERE id > ? ORDER BY id LIMIT ?',
    ),
    getKey: db.prepare<[string], { request_hash: string; response: string }>('SELECT request_hash, response FROM idempotency WHERE key = ?'),
    putKey: db.prepare<[string, string, string]>('INSERT INTO idempotency (key, request_hash, response) VALUES (?, ?, ?)'),
    addJob: db.prepare<[string, string, string, number, string]>("INSERT INTO jobs (id, iteration_id, phase, generation, status, started_at) VALUES (?, ?, ?, ?, 'running', ?)"),
    endJob: db.prepare<[string, string | null, string, string]>('UPDATE jobs SET status = ?, error = ?, ended_at = ? WHERE id = ?'),
    interruptJobs: db.prepare<[string]>("UPDATE jobs SET status = 'interrupted', error = 'engine stopped while the job was running', ended_at = ? WHERE status = 'running'"),
    addRun: db.prepare<[string, string, string, string, string, number]>("INSERT INTO agent_runs (id, iteration_id, phase, label, status, started_at, cost_usd) VALUES (?, ?, ?, ?, 'running', ?, ?)"),
    endRun: db.prepare<[string, string | null, number, string, string]>('UPDATE agent_runs SET status = ?, error = ?, cost_usd = ?, ended_at = ? WHERE id = ?'),
    interruptRuns: db.prepare<[string]>("UPDATE agent_runs SET status = 'interrupted', ended_at = ? WHERE status = 'running'"),
    runs: db.prepare<[string], AgentRunRecord>('SELECT id, phase, label, status, cost_usd, error, started_at, ended_at FROM agent_runs WHERE iteration_id = ? ORDER BY rowid'),
    lastFailures: db.prepare<[string, string, number], { error: string | null }>("SELECT error FROM jobs WHERE iteration_id = ? AND phase = ? AND generation = ? AND status = 'failed' ORDER BY rowid DESC LIMIT 2"),
    attempts: db.prepare<[string, string, number], { n: number }>('SELECT count(*) AS n FROM jobs WHERE iteration_id = ? AND phase = ? AND generation = ?'),
  };

  function budgetOf(doc: IterationDoc): IterationWork['budget'] {
    let spent = 0;
    let reserved = 0;
    for (const run of sql.runs.all(doc.id)) {
      if (run.status === 'running' || run.status === 'interrupted') reserved += run.cost_usd;
      else spent += run.cost_usd;
    }
    return {
      limit_usd: settingsOf(doc).iteration_budget_usd + (doc.budget_extra_usd ?? 0),
      spent_usd: spent,
      ...(reserved > 0 ? { reserved_usd: reserved } : {}),
    };
  }

  function agentRuns(id: string, phase: PhaseName): AgentRuns {
    return {
      async track(label, run) {
        const runId = randomUUID();
        // Reserve before yielding to another worker. Interrupted runs retain their upper
        // bound across restarts. A settled run replaces the reservation with reported cost.
        const cap = db.transaction(() => {
          const doc = load(id);
          const settings = settingsOf(doc);
          const { limit_usd: limit, spent_usd, reserved_usd = 0 } = budgetOf(doc);
          const remaining = Math.floor((limit - spent_usd - reserved_usd) * 1e6) / 1e6;
          if (remaining <= 0) throw new PhaseBlockedError(`This iteration has reached its spending limit of $${limit.toFixed(2)} including reservations. Check running or interrupted agents before raising the limit.`);
          const allowance = Math.min(settings.agent_call_budget_usd, remaining);
          sql.addRun.run(runId, id, phase, label, now(), allowance);
          return allowance;
        }).immediate();
        let cost = 0;
        const end = (status: string, error: string | null) => {
          if (!closed) sql.endRun.run(status, error, cost, now(), runId);
        };
        try {
          const result = await run((usd) => void (cost += usd), cap);
          end('succeeded', null);
          return result;
        } catch (e) {
          end('failed', e instanceof Error ? e.message : String(e));
          throw e;
        }
      },
    };
  }

  function load(id: string): IterationDoc {
    const row = sql.getIteration.get(id);
    if (!row) throw new EngineError('not_found', `iteration ${id} does not exist`);
    return JSON.parse(row.doc) as IterationDoc;
  }

  function emit(doc: Pick<IterationDoc, 'workspace_id' | 'revision'> & { id: string | null; mode?: IterationDoc['mode'] }, type: string, actor: Actor, data: Record<string, unknown> = {}, simulated = doc.mode !== 'live'): void {
    const occurred_at = now();
    const info = sql.addEvent.run(type, occurred_at, doc.workspace_id, doc.id, actor.id, actor.role, doc.revision, simulated ? 1 : 0, JSON.stringify(data));
    pending.push({ schema_version: 1, id: Number(info.lastInsertRowid), type, occurred_at, workspace_id: doc.workspace_id, iteration_id: doc.id, actor, revision: doc.revision, simulated, data });
  }

  function manualFixGuard(actor: Actor, iterationId: string, what: string): { doc: IterationDoc; service: NonNullable<EngineOptions['manualFix']> } {
    if (actor.role !== 'owner' && actor.role !== 'operator') throw new EngineError('forbidden', `role ${actor.role} may not ${what} a manual fix`);
    const service = options.manualFix;
    if (!service) throw new EngineError('invalid', 'fixing by hand in GitLab is not available on this service');
    const doc = load(iterationId);
    if (doc.state !== 'MANUAL_FIX_REQUIRED') throw new EngineError('conflict', `${doc.id} is ${doc.state}, not waiting for a manual fix`);
    assertNotHandedOver(doc.workspace_id);
    return { doc, service };
  }

  /** Gives a workspace its database. Runs inside a transaction. */
  function storeProfile(actor: Actor, workspaceId: string, profile: NonNullable<Workspace['oracle_profile']>): void {
    const row = sql.getWorkspace.get(workspaceId);
    if (!row) throw new EngineError('not_found', `workspace ${workspaceId} does not exist`);
    assertNotHandedOver(workspaceId);
    oracleChanges.set(workspaceId, (oracleChanges.get(workspaceId) ?? 0) + 1);
    // The old result goes too: it says nothing about the new details, even if the name stayed the same.
    sql.updateWorkspace.run(JSON.stringify({ ...(JSON.parse(row.doc) as Workspace), oracle_profile: profile, oracle_check: null }), workspaceId);
    emit({ id: null, workspace_id: workspaceId, revision: 0 }, 'oracle.profile_linked', actor, { profile_id: profile.profile_id, environment: profile.environment });
  }

  function save(doc: IterationDoc): void {
    doc.updated_at = now();
    sql.putIteration.run(doc.id, JSON.stringify(doc));
  }

  /** Runs `fn` in a transaction and publishes its events only after the commit. */
  function atomically<T>(fn: () => T): T {
    pending = [];
    try {
      const result = db.transaction(fn).immediate();
      const committed = pending;
      pending = [];
      for (const event of committed) for (const listener of listeners) listener(event);
      return result;
    } catch (e) {
      pending = [];
      if (e instanceof TransitionError) throw new EngineError(e.code === 'forbidden_role' ? 'forbidden' : 'conflict', e.message);
      throw e;
    }
  }

  function once<T>(key: string, request: unknown, fn: () => T): T {
    const hash = sha256(JSON.stringify(request));
    return atomically(() => {
      const seen = sql.getKey.get(key);
      if (seen) {
        if (seen.request_hash !== hash) throw new EngineError('conflict', 'this idempotency key was already used for a different request');
        return JSON.parse(seen.response) as T;
      }
      const result = fn();
      sql.putKey.run(key, hash, JSON.stringify(result));
      return result;
    });
  }

  function move(doc: IterationDoc, command: string, actor: Actor, satisfied: readonly string[] = [], data: Record<string, unknown> = {}): void {
    const result = resolveTransition(iterationTransitions, { command, state: doc.state, previous: doc.previous_state, role: actor.role, satisfied: new Set(satisfied) });
    doc.state = result.to;
    doc.previous_state = result.previous;
    doc.revision += 1;
    emit(doc, result.event, actor, data);
  }

  function movePhase(doc: IterationDoc, phase: PhaseName, command: string, satisfied: readonly string[], data: Record<string, unknown> = {}): void {
    const record = doc.phases[phase];
    const result = resolveTransition(phaseTransitions, { command, state: record.status, previous: null, role: 'engine', satisfied: new Set(satisfied) });
    record.status = result.to;
    doc.revision += 1;
    emit(doc, result.event, ENGINE_ACTOR, { phase, ...data });
  }

  function interruptPhase(doc: IterationDoc, phase: PhaseName, error: string): void {
    doc.phases[phase].error_class = 'interrupted';
    doc.phases[phase].error = error;
    movePhase(doc, phase, 'fail', [], { error_class: 'interrupted' });
  }

  function requireRole(actor: Actor, tableCommand: string): void {
    const allowed = iterationTransitions.some((t) => t.command === tableCommand && t.roles.includes(actor.role));
    if (!allowed) throw new EngineError('forbidden', `role ${actor.role} may not ${tableCommand}`);
  }

  function artifactUnchanged(path: string, hash: string): boolean {
    const absolute = resolveInside(options.dataDir, path);
    return existsSync(absolute) && sha256(readFileSync(absolute)) === hash;
  }

  const guidelinesDir = options.guidelinesDir ?? defaultGuidelinesDir;
  function guidelineHashes(doc: IterationDoc, gate: GateId): Record<string, string> {
    const stages = [...new Set(GATE_COVERS[gate].flatMap((phase) => stagesFor(phase, doc.flow)))];
    return Object.fromEntries(loadGuidelines(guidelinesDir, stages).map((g) => [g.path, g.sha256]));
  }
  function changedPaths(before: Record<string, string>, after: Record<string, string>): string[] {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((path) => before[path] !== after[path]).sort();
  }
  /** Approved gates whose guidelines no longer match what the approver saw. */
  function staleApprovals(doc: IterationDoc): Reapproval {
    const gates: Reapproval['gates'] = [];
    for (const [id, record] of Object.entries(doc.gates) as [GateId, NonNullable<IterationDoc['gates'][GateId]>][]) {
      if (record.status !== 'APPROVED' || !record.guideline_hashes) continue;
      const hashes = guidelineHashes(doc, id);
      const changed = changedPaths(record.guideline_hashes, hashes);
      if (changed.length > 0) gates.push({ id, changed, hashes });
    }
    return { gates: gates.sort((a, b) => (a.id < b.id ? -1 : 1)) };
  }

  function nextAction(doc: IterationDoc): NextAction {
    if (doc.handed_off_at) return { kind: 'idle' };
    if (doc.state === 'REAPPROVAL_REQUIRED' || doc.state === 'RUNNING' || doc.state === 'VERIFYING') {
      try {
        const packet = staleApprovals(doc);
        if (doc.state === 'REAPPROVAL_REQUIRED') {
          return JSON.stringify(packet) === JSON.stringify(doc.reapproval) ? { kind: 'idle' } : { kind: 'reapproval', packet };
        }
        if (packet.gates.length > 0) return { kind: 'reapproval', packet };
      } catch (e) {
        if (!(e instanceof EngineError)) throw e;
        return doc.state === 'REAPPROVAL_REQUIRED' ? { kind: 'idle' } : { kind: 'block', reason: e.message };
      }
    }
    if (doc.state === 'FIX_REQUESTED') return { kind: 'fix_dispatch' };
    if (doc.state !== 'RUNNING' && doc.state !== 'VERIFYING') return { kind: 'idle' };
    for (const phase of stagesOf(doc)) {
      const record = doc.phases[phase];
      if (record.status === 'SUCCEEDED' || record.status === 'SKIPPED') {
        if (phase === 'service_fit' || phase === 'service_check') {
          if (doc.service?.questions?.some((q) => !q.answer)) return { kind: 'ask', waitingFor: 'service_questions' };
          // Unsure is no advice to decide on. The check after the requirements always has an answer.
          if (doc.service && !doc.service.decision && doc.service.recommendation.action !== 'unsure') return { kind: 'ask', waitingFor: 'service_decision' };
        }
        if (phase === 'specify' && !doc.questions?.items.every((q) => q.answer)) return { kind: 'ask', waitingFor: 'questions' };
        if (phase === 'architecture_assess' && record.status !== 'SKIPPED' && !doc.architecture?.selection) return { kind: 'ask', waitingFor: 'architecture_selection' };
        const gate = GATE_AFTER[phase];
        if (gate && !doc.gates[gate]) {
          try {
            guidelineHashes(doc, gate);
          } catch (e) {
            if (!(e instanceof EngineError)) throw e;
            return { kind: 'block', reason: e.message };
          }
          return { kind: 'open_gate', gate };
        }
        continue;
      }
      if (phase === 'verification') {
        if (doc.state === 'RUNNING') return { kind: 'begin_verification' };
        if (record.status === 'FAILED' && record.error_class === 'verification_failed') return { kind: 'verification_failed' };
      }
      // The approved requirements need no backend, so there is no service to look for.
      if (phase === 'service_check' && !rolesOf(doc).includes('backend') && (record.status === 'PENDING' || record.status === 'STALE')) return { kind: 'no_service_check' };
      if (doc.mode === 'live' && !options.liveRunner) return { kind: 'block', reason: NO_LIVE_RUNNER };
      if (record.status === 'FAILED') {
        if (record.error_class === 'needs_person') return { kind: 'block', reason: record.error ?? `${phase} needs a person to look at it` };
        const [last, previous] = doc.mode === 'live' ? sql.lastFailures.all(doc.id, phase, record.generation) : [];
        if (last?.error && last.error === previous?.error) return { kind: 'block', reason: `${phase} failed twice in the same way, so it was not tried again: ${last.error}` };
        const used = sql.attempts.get(doc.id, phase, record.generation)?.n ?? 0;
        if (used >= settingsOf(doc).max_job_attempts) return { kind: 'block', reason: `${phase} failed ${used} times: ${record.error ?? 'unknown error'}` };
      }
      if (phase === 'implementation' && !doc.passes.current_counted && doc.passes.used >= doc.passes.max) {
        return { kind: 'block', reason: `all ${doc.passes.max} implementation passes have been used` };
      }
      return { kind: 'run', phase };
    }
    return { kind: 'finish' };
  }

  /** Marks `target` and everything after it as needing to run again, and withdraws the approvals that covered them. */
  function invalidateFrom(doc: IterationDoc, target: PhaseName): void {
    const order = stagesOf(doc);
    const from = order.indexOf(target);
    for (const phase of order.slice(from)) {
      const record = doc.phases[phase];
      if (record.status === 'SUCCEEDED' || record.status === 'SKIPPED') movePhase(doc, phase, 'invalidate', ['upstream_changed']);
      if (record.status !== 'PENDING') record.generation += 1;
      record.error = null;
      record.error_class = null;
      Reflect.deleteProperty(doc.artifacts, phase);
      const gate = GATE_AFTER[phase];
      if (gate) Reflect.deleteProperty(doc.gates, gate);
    }
    if (from <= order.indexOf('specify')) doc.questions = null;
    if (from <= order.indexOf('architecture_assess')) {
      doc.architecture = null;
      doc.inherited_architecture = null;
    }
    if (from <= order.indexOf('requirements')) {
      doc.impact = null;
      // What a person chose stands. What was read from the requirements is read again.
      if (doc.scope?.decided_by === 'requirements') delete doc.scope;
    }
    if (target === 'discovery') doc.baseline = null;
    doc.passes.current_counted = false;
  }

  function applyNonPhaseAction(id: string, action: Exclude<NextAction, { kind: 'idle' } | { kind: 'run' }>): void {
    atomically(() => {
      const doc = load(id);
      // Re-derive inside the transaction: a command may have landed since the scheduler looked.
      if (JSON.stringify(nextAction(doc)) !== JSON.stringify(action)) return;
      switch (action.kind) {
        case 'reapproval':
          doc.reapproval = action.packet;
          if (doc.state === 'REAPPROVAL_REQUIRED') {
            doc.revision += 1;
            emit(doc, 'gate.reapproval_updated', ENGINE_ACTOR, { gates: action.packet.gates.map((g) => g.id) });
          } else {
            move(doc, 'invalidate_approval', ENGINE_ACTOR, ['approved_inputs_changed'], { gates: action.packet.gates.map((g) => g.id) });
          }
          break;
        case 'ask':
          if (action.waitingFor === 'questions') doc.questions ??= { items: simulatedQuestions(doc) };
          else if (action.waitingFor === 'architecture_selection') {
            const all = simulatedRecommendation(sha256(doc.requirements));
            const place = placeOf(doc);
            doc.architecture ??= { recommendation: onlyFor(place ? forExistingSystem(all, place === 'open' ? undefined : place) : all, rolesOf(doc)), selection: null };
          }
          doc.waiting_for = action.waitingFor;
          move(doc, 'ask_clarification', ENGINE_ACTOR, [], { kind: action.waitingFor, ...(action.waitingFor === 'service_decision' && doc.service?.earlier ? { again: true } : {}) });
          break;
        case 'no_service_check':
          movePhase(doc, 'service_check', 'skip', ['human_skip_or_non_applicability_recorded']);
          if (doc.service && !doc.service.decision) doc.service.decision = { action: 'none', reason: null, followed_advice: true, actor_id: ENGINE_ACTOR.id, timestamp: now() };
          break;
        case 'open_gate': {
          const hashes: Record<string, string> = {};
          // The service advice is decided on apart from the gates, so none of them asks for it.
          for (const [phase, artifact] of Object.entries(doc.artifacts)) if (phase !== 'service_fit' && phase !== 'service_check') hashes[artifact.path] = artifact.sha256;
          doc.gate = { id: action.gate, opened_at: now(), artifact_hashes: hashes, guideline_hashes: guidelineHashes(doc, action.gate) };
          move(doc, 'open_gate', ENGINE_ACTOR, [], { gate_id: action.gate });
          break;
        }
        case 'begin_verification':
          move(doc, 'begin_verification', ENGINE_ACTOR, ['implementation_pass_finished']);
          break;
        case 'verification_failed':
          if (doc.passes.used < doc.passes.max) {
            const record = doc.phases.implementation;
            movePhase(doc, 'implementation', 'invalidate', ['upstream_changed']);
            record.generation += 1;
            const verification = doc.phases.verification;
            verification.generation += 1;
            verification.error = null;
            verification.error_class = null;
            doc.passes.current_counted = false;
            move(doc, 'verification_retry', ENGINE_ACTOR, ['verification_failed', 'pass_budget_remaining']);
          } else {
            move(doc, 'verification_exhausted', ENGINE_ACTOR, ['verification_failed', 'pass_budget_exhausted']);
          }
          break;
        case 'fix_dispatch': {
          if (!doc.fix) throw new Error(`${id} is FIX_REQUESTED without a recorded fix`);
          invalidateFrom(doc, doc.fix.target_phase);
          doc.fix = null;
          move(doc, 'fix_dispatch', ENGINE_ACTOR);
          break;
        }
        case 'finish':
          move(doc, 'open_merge_requests', ENGINE_ACTOR, ['final_gate_approved', 'approvals_valid']);
          move(doc, 'merge_started', ENGINE_ACTOR, ['merge_authorized', 'required_pipelines_succeeded']);
          move(doc, 'all_merged', ENGINE_ACTOR, ['all_participating_mrs_merged']);
          move(doc, 'complete', ENGINE_ACTOR);
          break;
        case 'block':
          doc.blocker = action.reason;
          move(doc, 'block', ENGINE_ACTOR, [], { reason: action.reason });
          break;
      }
      save(doc);
    });
  }

  /** From the words of the request and of any correction to it. */
  function simulatedScope(doc: IterationDoc): NonNullable<IterationDoc['scope']> {
    const corrections = (doc.overrides ?? []).filter((o) => o.target_phase === 'requirements').map((o) => o.comment);
    const last = corrections.length > 0 ? scopeFromText(corrections.join('\n')) : null;
    return last && last.builds !== 'both' ? last : scopeFromText([doc.title, doc.requirements, ...corrections].join('\n'));
  }

  async function simulatePhase(doc: IterationDoc, phase: PhaseName, generation: number): Promise<Outcome> {
    if (options.phaseDelayMs) await new Promise((r) => setTimeout(r, options.phaseDelayMs));
    await options.hooks?.beforeSideEffect?.(phase);
    const path = `artifacts/${doc.id}/${phase}.g${generation}.md`;
    const scoped = doc.scope ? doc : { ...doc, scope: simulatedScope(doc) };
    const fit = phase === 'service_fit' || phase === 'service_check' ? simulatedFit(
      { ...doc, preferred: doc.preferred_service, frontend_only: scoped.scope?.builds === 'frontend' }, catalogue.offeredTo(doc.mode),
      phase === 'service_check' ? { requirements: statements(doc.requirements), answers: (doc.service?.questions ?? []).map((q) => q.answer?.text ?? '') } : undefined,
    ) : null;
    const target = doc.service?.decision?.service;
    const drafts = phase === 'architecture_design' && rolesOf(scoped).includes('backend') && doc.service?.decision?.action !== 'none'
      ? simulatedServices(doc, target ? catalogue.offeredTo(doc.mode).find((s) => s.id === target.id) ?? null : null, target ? catalogue.contract(target.id) : null) : [];
    const content = simulatedArtifact(fit ? { ...scoped, service: { recommendation: fit, decision: null } } : scoped, phase, generation) + (drafts.length > 0 ? `\n${renderDrafts(drafts)}\n` : '');
    const hash = sha256(content);
    // Reconcile before acting: an earlier attempt may have done this and died before committing.
    let sideEffect: 'written' | 'reconciled' = 'reconciled';
    if (!artifactUnchanged(path, hash)) {
      const absolute = resolveInside(options.dataDir, path);
      mkdirSync(dirname(absolute), { recursive: true });
      await writeFileAtomic(absolute, content);
      sideEffect = 'written';
    }
    await options.hooks?.afterSideEffect?.(phase);
    return { path, sha256: hash, side_effect: sideEffect, output: fit ? { content, service_fit: fit } : null };
  }

  /** The output an earlier attempt at this generation already saved, if it is complete and untouched. */
  function savedOutput(phase: PhaseName, path: string, sidecar: string): Produced | null {
    const file = resolveInside(options.dataDir, sidecar);
    if (!existsSync(file)) return null;
    try {
      const output = parsePhaseOutput(phase, JSON.parse(readFileSync(file, 'utf8')));
      return artifactUnchanged(path, sha256(output.content)) ? output : null;
    } catch {
      return null;
    }
  }

  /** Hash the same bytes we pass to the runner. Never adopt edits to a reviewed generation. */
  function verifiedInputs(doc: IterationDoc): Partial<Record<PhaseName, string>> {
    const inputs: Partial<Record<PhaseName, string>> = {};
    for (const phase of stagesOf(doc)) {
      const artifact = doc.artifacts[phase];
      if (!artifact) continue;
      let bytes: Buffer;
      try {
        bytes = readFileSync(resolveInside(options.dataDir, artifact.path));
      } catch {
        throw new PhaseBlockedError(`Cannot read ${artifact.path}. Restore the recorded file before unblocking.`);
      }
      if (sha256(bytes) !== artifact.sha256) {
        throw new PhaseBlockedError(`${artifact.path} changed outside the engine. Restore the recorded file before unblocking. Use Fix at a gate to request changes.`);
      }
      inputs[phase] = bytes.toString('utf8');
    }
    return inputs;
  }

  async function runLivePhase(doc: IterationDoc, phase: PhaseName, generation: number, signal: AbortSignal): Promise<Outcome> {
    const runner = options.liveRunner;
    if (!runner) throw new PhaseBlockedError(NO_LIVE_RUNNER);
    await options.hooks?.beforeSideEffect?.(phase);
    const base = `artifacts/${doc.id}/${phase}.g${generation}`;
    const path = `${base}.md`;
    const sidecar = `${base}.result.json`;
    const inputs = verifiedInputs(doc);
    let output = savedOutput(phase, path, sidecar);
    const sideEffect = output ? 'reconciled' : 'written';
    if (!output) {
      output = parsePhaseOutput(phase, await runner.run({ doc, phase, generation, inputs, findings: doc.findings ?? null, signal, agents: agentRuns(doc.id, phase), ...(CATALOGUE_PHASES.has(phase) ? { catalogue: catalogueFor(doc) } : {}) }));
      if (closed) throw new Error('the engine closed while this phase was running');
      const absolute = resolveInside(options.dataDir, path);
      mkdirSync(dirname(absolute), { recursive: true });
      await writeFileAtomic(absolute, output.content);
      // Written last: its presence means the document above is complete.
      await writeFileAtomic(resolveInside(options.dataDir, sidecar), JSON.stringify(output));
    }
    await options.hooks?.afterSideEffect?.(phase);
    return { path, sha256: sha256(output.content), side_effect: sideEffect, output };
  }

  function verdictOf(doc: IterationDoc, phase: PhaseName, output: Produced | null): { passed: boolean; findings: string } {
    if (phase !== 'verification') return { passed: true, findings: '' };
    if (output?.verification) return output.verification;
    return { passed: doc.passes.used > doc.simulation.verify_failures, findings: 'simulated verification failure' };
  }

  async function runPhase(id: string, phase: PhaseName): Promise<void> {
    const jobId = randomUUID();
    const started = atomically(() => {
      const doc = load(id);
      const action = nextAction(doc);
      if (action.kind !== 'run' || action.phase !== phase) return null;
      const record = doc.phases[phase];
      movePhase(doc, phase, record.status === 'PENDING' ? 'start' : 'rerun', ['attempt_budget_remaining']);
      if (phase === 'implementation' && !doc.passes.current_counted) {
        doc.passes.used += 1;
        doc.passes.current_counted = true;
      }
      sql.addJob.run(jobId, id, phase, record.generation, now());
      save(doc);
      return { generation: record.generation, doc };
    });
    if (!started) return;

    const controller = new AbortController();
    running.set(id, controller);
    let outcome: Outcome;
    try {
      outcome = started.doc.mode === 'live'
        ? await runLivePhase(started.doc, phase, started.generation, controller.signal)
        : await simulatePhase(started.doc, phase, started.generation);
    } catch (e) {
      outcome = { error: e instanceof Error ? e.message : String(e), needsPerson: e instanceof PhaseBlockedError };
    } finally {
      running.delete(id);
    }
    if (closed) return;

    atomically(() => {
      // Reload: the iteration may have been paused or canceled while the work ran.
      // The outcome is recorded regardless; only scheduling depends on the state.
      const doc = load(id);
      const record = doc.phases[phase];
      const attempt = sql.attempts.get(id, phase, record.generation)?.n ?? 0;
      if ('error' in outcome) {
        record.error_class = outcome.needsPerson ? 'needs_person' : 'infrastructure';
        record.error = outcome.error;
        movePhase(doc, phase, 'fail', [], { attempt, error_class: record.error_class });
        sql.endJob.run('failed', outcome.error, now(), jobId);
        save(doc);
        return;
      }
      const verdict = verdictOf(doc, phase, outcome.output);
      if (!verdict.passed) {
        record.error_class = 'verification_failed';
        record.error = verdict.findings;
        doc.findings = verdict.findings;
        movePhase(doc, phase, 'fail', [], { attempt, error_class: 'verification_failed' });
      } else {
        record.error_class = null;
        record.error = null;
        if (phase === 'verification') doc.findings = null;
        if (phase === 'service_fit' && outcome.output?.service_fit) {
          const fit = outcome.output.service_fit;
          doc.service = { recommendation: fit, first: fit, decision: null, ...(fit.action === 'unsure' && fit.questions.length > 0 ? { questions: fit.questions.map((q) => ({ ...q, answer: null })) } : {}) };
        }
        if (phase === 'service_check' && outcome.output?.service_fit) {
          const fit = outcome.output.service_fit;
          const before = doc.service;
          const decided = before?.decision ?? null;
          const stands = before && decided && stillStands(decided, before.recommendation, fit);
          doc.service = { ...before, recommendation: fit, decision: stands ? decided : null, ...(decided && !stands ? { earlier: decided } : {}) };
        }
        if (phase === 'merge') publishServices(doc, outcome.output?.delivered);
        if (phase === 'specify' && outcome.output?.questions) doc.questions = { items: outcome.output.questions.map((q) => ({ ...q, answer: null })) };
        if (phase === 'architecture_assess' && outcome.output?.recommendation) doc.architecture = { recommendation: outcome.output.recommendation, selection: null };
        if (phase === 'requirements' && !doc.scope) {
          const found = outcome.output?.scope;
          if (found) doc.scope = { ...found, decided_by: 'requirements' };
          else if (doc.mode !== 'live') doc.scope = simulatedScope(doc);
        }
        if (phase === 'discovery') doc.baseline = outcome.output?.baseline ?? { database: 'unknown' };
        if (phase === 'requirements' && doc.flow === 'defect_fix') doc.impact = outcome.output?.impact ?? (doc.mode === 'live' ? null : simulatedImpact());
        doc.artifacts[phase] = { path: outcome.path, sha256: outcome.sha256 };
        movePhase(doc, phase, 'succeed', ['outputs_validated'], { attempt, side_effect: outcome.side_effect });
      }
      sql.endJob.run('succeeded', null, now(), jobId);
      save(doc);
    });
  }

  const CATALOGUE_PHASES: ReadonlySet<PhaseName> = new Set(['service_fit', 'service_check', 'architecture_assess', 'architecture_design']);

  /** What exists and what is being built, for the architect. */
  function catalogueFor(doc: IterationDoc): CatalogueContext {
    const target = doc.service?.decision?.service;
    return {
      services: catalogue.offeredTo(doc.mode),
      in_progress: engine.listIterations()
        .filter((i) => i.id !== doc.id && i.mode === doc.mode && i.state !== 'COMPLETED' && i.state !== 'CANCELED' && rolesOf(i).includes('backend') && i.service?.decision?.action !== 'none')
        .map((i) => ({ iteration_id: i.id, title: i.title, service: i.service?.decision?.service?.name ?? i.service?.decision?.name ?? 'not decided yet' })),
      ...(target ? { contract: catalogue.contract(target.id) } : {}),
    };
  }

  /**
   * Whether the place of a backend change is settled: in the existing service, in a new one, still `open` (an existing
   * system without a decision about its service), or null when there is no existing system.
   */
  function placeOf(doc: IterationDoc): 'existing' | 'microservices' | 'open' | null {
    const action = doc.service?.decision?.action;
    if (action === 'enhance') return 'existing';
    if (doc.flow !== 'brownfield') return null;
    return action === 'new' ? 'microservices' : 'open';
  }

  /** Puts what a finished iteration built into the catalogue. Runs inside the transaction that records the merge. */
  function publishServices(doc: IterationDoc, delivered: Produced['delivered']): void {
    const decision = doc.service?.decision;
    if (delivered?.backend === false || !rolesOf(doc).includes('backend') || decision?.action === 'none') return;
    const design = doc.artifacts.architecture_design;
    let drafts: ReturnType<typeof parseDrafts> = [];
    if (design && artifactUnchanged(design.path, design.sha256)) {
      try {
        drafts = parseDrafts(readFileSync(resolveInside(options.dataDir, design.path), 'utf8'));
      } catch { /* A design from before there was a catalogue. */ }
    }
    const contractAt = (path: string): NewContract => {
      const file = delivered?.contracts.find((c) => c.path === path);
      const read = file ? parseContract(file.text) : null;
      return read?.ok ? { document: read.document, source: 'code' } : null;
    };
    const iteration = { id: doc.id, title: doc.title, workspace_id: doc.workspace_id, simulated: doc.mode !== 'live' };
    const record = (service: Service | null) => {
      if (service) emit(doc, service.history.length > 1 ? 'catalogue.service_updated' : 'catalogue.service_added', ENGINE_ACTOR, { service_id: service.id, name: service.name });
    };
    for (const { openapi, ...draft } of drafts) record(catalogue.publish({ iteration, draft, contract: contractAt(draft.contract_path) ?? { document: openapi, source: 'design' } }));
    if (drafts.length > 0 || !decision) return;
    // Without a design of its own, as in a fix that left the architecture out, only the decision and the code are known.
    const { service } = decision;
    const contract_path = service?.contract_path ?? 'openapi.json';
    record(catalogue.publish({
      iteration, contract: contractAt(contract_path), keepWords: true,
      draft: { service_id: service?.id ?? null, name: service?.name ?? decision.name ?? doc.title.slice(0, 80), description: doc.requirements.slice(0, 1500), capabilities: [], security: 'Not described yet.', directory: service?.directory ?? '', contract_path },
    }));
  }

  function recover(): void {
    // Source that was chosen before there was a catalogue is a service too.
    atomically(() => {
      for (const { id } of engine.listWorkspaces()) {
        const { backend } = readSources(options.dataDir, id);
        if (backend) catalogueSource(ENGINE_ACTOR, id, backend, null);
      }
    });
    atomically(() => {
      sql.interruptJobs.run(now());
      sql.interruptRuns.run(now());
      for (const row of sql.listIterations.all()) {
        const doc = JSON.parse(row.doc) as IterationDoc;
        let changed = false;
        for (const phase of stagesOf(doc)) {
          if (doc.phases[phase].status !== 'RUNNING') continue;
          interruptPhase(doc, phase, 'the engine stopped while this phase was running');
          changed = true;
        }
        if (changed) save(doc);
      }
    });
  }

  function apply(actor: Actor, doc: IterationDoc, command: Command): void {
    switch (command.type) {
      case 'start':
      case 'pause':
      case 'resume':
      case 'cancel':
        move(doc, command.type, actor, ['previous_state_recorded']);
        break;
      case 'unblock': {
        if (command.note) {
          const stopped = stagesOf(doc).filter((phase) => doc.phases[phase].status === 'FAILED');
          if (stopped.length === 0) throw new EngineError('invalid', 'no phase of this iteration has stopped, so there is nothing to give this answer to');
          for (const phase of stopped) (doc.overrides ??= []).push({ target_phase: phase, comment: command.note, actor_id: actor.id, actor_role: actor.role, timestamp: now() });
        }
        move(doc, 'unblock', actor, ['blocker_resolved', 'previous_state_recorded']);
        doc.blocker = null;
        // A person looked at it and chose to continue: failed phases get a fresh set of attempts.
        for (const phase of stagesOf(doc)) {
          const record = doc.phases[phase];
          if (record.status === 'FAILED' && record.error_class !== 'verification_failed') {
            record.generation += 1;
            record.error_class = null;
          }
        }
        break;
      }
      case 'answer': {
        const asked = askedOf(doc);
        const question = asked?.find((q) => q.id === command.question_id);
        if (doc.state !== 'WAITING_CLARIFICATION' || !asked) throw new EngineError('conflict', 'this iteration is not waiting for clarification answers');
        if (!question) throw new EngineError('not_found', `question ${command.question_id} does not exist`);
        question.answer = { text: command.answer.trim(), actor_id: actor.id, timestamp: now() };
        if (asked.every((q) => q.answer)) {
          doc.waiting_for = null;
          move(doc, 'clarifications_answered', actor, ['no_open_questions']);
        } else {
          doc.revision += 1;
          emit(doc, 'clarification.answered', actor, { question_id: question.id });
        }
        break;
      }
      case 'defer': {
        const asked = askedOf(doc);
        if (doc.state !== 'WAITING_CLARIFICATION' || !asked) throw new EngineError('conflict', 'this iteration is not waiting for clarification answers');
        if (!asked.some((q) => q.id === command.question_id && !q.answer)) throw new EngineError('not_found', `open question ${command.question_id} does not exist`);
        doc.blocker = command.reason.trim();
        move(doc, 'defer_clarification', actor, [], { question_id: command.question_id });
        break;
      }
      case 'select_architecture': {
        if (doc.state !== 'WAITING_CLARIFICATION' || doc.waiting_for !== 'architecture_selection' || !doc.architecture) throw new EngineError('conflict', 'this iteration is not waiting for an architecture selection');
        const result = validateSelection(command.selection, doc.architecture.recommendation);
        if (!result.ok) throw new EngineError('invalid', result.message);
        doc.architecture.selection = { ...result.selection, actor_id: actor.id, timestamp: now() };
        doc.waiting_for = null;
        move(doc, 'clarifications_answered', actor, ['no_open_questions'], { kind: 'architecture_selection' });
        break;
      }
      case 'decide_service': {
        if (doc.state !== 'WAITING_CLARIFICATION' || doc.waiting_for !== 'service_decision' || !doc.service) throw new EngineError('conflict', 'this iteration is not waiting for a decision about its service');
        const result = decideService(command.decision, doc.service.recommendation, catalogue.offeredTo(doc.mode), doc.workspace_id);
        if (!result.ok) throw new EngineError('invalid', result.message);
        const { choice } = result;
        const from = doc.workspace_id;
        const moved = moveToService(doc, choice);
        studyExisting(doc, choice, moved);
        doc.service.decision = { ...choice, actor_id: actor.id, timestamp: now() };
        delete doc.service.earlier;
        doc.waiting_for = null;
        move(doc, 'clarifications_answered', actor, ['no_open_questions'], { kind: 'service_decision', action: choice.action, followed_advice: choice.followed_advice, ...(choice.service ? { service_id: choice.service.id } : {}), ...(moved ? { moved_from: from } : {}) });
        break;
      }
      case 'decide_gate':
        decide(actor, doc, command.gate_id, command.decision);
        break;
      case 'capture_fix': {
        move(doc, 'capture_fix', actor, ['diff_captured']);
        const verification = doc.phases.verification;
        verification.generation += 1;
        verification.error = null;
        verification.error_class = null;
        break;
      }
      case 'authorize_new_run': {
        move(doc, 'authorize_new_run', actor, ['bounded_budget_given'], { passes_max: doc.passes.max + 1 });
        doc.passes.max += 1;
        doc.passes.current_counted = false;
        movePhase(doc, 'implementation', 'invalidate', ['upstream_changed']);
        doc.phases.implementation.generation += 1;
        const verification = doc.phases.verification;
        verification.generation += 1;
        verification.error = null;
        verification.error_class = null;
        break;
      }
      case 'raise_budget': {
        if (doc.state === 'COMPLETED' || doc.state === 'CANCELED') throw new EngineError('conflict', 'this iteration is over');
        doc.budget_extra_usd = (doc.budget_extra_usd ?? 0) + command.amount_usd;
        doc.revision += 1;
        emit(doc, 'budget.raised', actor, { amount_usd: command.amount_usd });
        break;
      }
      case 'reapprove': {
        const packet = doc.reapproval;
        if (doc.state !== 'REAPPROVAL_REQUIRED' || !packet) throw new EngineError('conflict', 'nothing is waiting for re-approval');
        if (JSON.stringify(staleApprovals(doc)) !== JSON.stringify(packet)) throw new EngineError('conflict', 'the guidelines changed again after this re-approval was prepared; review the updated list');
        move(doc, 'reapprove', actor, ['gate_revision_matches'], { gates: packet.gates.map((g) => g.id) });
        for (const item of packet.gates) {
          const record = doc.gates[item.id];
          if (record) doc.gates[item.id] = { ...record, actor_id: actor.id, actor_role: actor.role, timestamp: now(), guideline_hashes: item.hashes };
        }
        doc.reapproval = null;
        break;
      }
    }
  }

  /** The questions a person is asked right now, if any. */
  function askedOf(doc: IterationDoc): Question[] | null {
    return (doc.waiting_for === 'questions' ? doc.questions?.items : doc.waiting_for === 'service_questions' ? doc.service?.questions : null) ?? null;
  }

  /** The code of a service is in its own workspace, so that is where work on it happens. Nothing was written elsewhere yet. */
  function moveToService(doc: IterationDoc, choice: ServiceChoice): boolean {
    const home = choice.service?.workspace_id;
    if (home === undefined || home === doc.workspace_id) return false;
    if (!sql.getWorkspace.get(home)) throw new EngineError('not_found', `the workspace of ${choice.service?.name ?? 'that service'} does not exist on this computer`);
    assertNotHandedOver(home);
    doc.workspace_id = home;
    setSource(doc);
    if (doc.inherited_architecture) {
      // The architecture that a fix keeps is the one of the workspace it is in now. Without one it is needed after all.
      const kept = approvedArchitecture(doc);
      if (kept) doc.inherited_architecture = kept;
      else {
        doc.inherited_architecture = null;
        delete doc.gates.G3;
        for (const phase of ['architecture_assess', 'architecture_design'] as const) {
          movePhase(doc, phase, 'invalidate', ['upstream_changed']);
          doc.phases[phase].generation += 1;
        }
      }
    }
    return true;
  }

  /** Code that was there before is read, and its baseline approved, before a change to it is planned. A fix goes without. */
  function studyExisting(doc: IterationDoc, choice: ServiceChoice, moved: boolean): void {
    const read = 'discovery' in doc.phases;
    if (read && moved && doc.phases.discovery.status !== 'PENDING') {
      // What was read is the code of the workspace it came from.
      if (doc.phases.discovery.status === 'SUCCEEDED') movePhase(doc, 'discovery', 'invalidate', ['upstream_changed']);
      doc.phases.discovery.generation += 1;
      delete doc.artifacts.discovery;
      delete doc.gates.G0;
      doc.baseline = null;
    }
    if (read || !choice.service || doc.flow === 'defect_fix' || !holdsExistingCode(catalogue.detail(choice.service.id))) return;
    doc.flow = 'brownfield';
    doc.phases.discovery = freshPhase();
    if (doc.service) doc.service.adds_baseline = true;
    setSource(doc);
    // An approval stands, although its stage now also counts the guidelines for existing systems.
    for (const [gate, record] of Object.entries(doc.gates) as [GateId, NonNullable<IterationDoc['gates'][GateId]>][]) {
      if (record.guideline_hashes) record.guideline_hashes = { ...guidelineHashes(doc, gate), ...record.guideline_hashes };
    }
  }

  function approvedArchitecture(doc: IterationDoc): NonNullable<IterationDoc['inherited_architecture']> | null {
    const source = engine.listIterations()
      .filter((i) => i.workspace_id === doc.workspace_id && i.mode === doc.mode && i.state === 'COMPLETED' && i.architecture?.selection)
      .sort((a, b) => (a.updated_at < b.updated_at ? -1 : 1))
      .at(-1);
    const selection = source?.architecture?.selection;
    return source && selection ? { iteration_id: source.id, ...(selection.backend ? { backend: selection.backend } : {}), ...(selection.frontend ? { frontend: selection.frontend } : {}) } : null;
  }

  /** Records that a defect fix does not need some stages. Refused unless the assessment on record says so. */
  function omitStages(doc: IterationDoc, gateId: GateId, omitted: ('specification' | 'architecture')[], record: { actor_id: string; actor_role: Actor['role']; timestamp: string }): void {
    if (doc.flow !== 'defect_fix') throw new EngineError('policy', 'only a defect fix can leave stages out');
    if (gateId !== 'G1') throw new EngineError('policy', 'which stages a defect fix needs can only be decided at G1');
    for (const stage of omitted) {
      const assessed = doc.impact?.[stage];
      if (!assessed) throw new EngineError('policy', `there is no impact assessment for the ${stage}, so it cannot be left out`);
      if (assessed.affected) throw new EngineError('policy', `the assessment says the ${stage} is affected by this defect (${assessed.rationale}), so it cannot be left out`);
    }
    if (omitted.includes('architecture')) {
      const kept = approvedArchitecture(doc);
      if (!kept) throw new EngineError('policy', 'this workspace has no approved architecture for the fix to keep, so the architecture stage cannot be left out');
      doc.inherited_architecture = kept;
    }
    const stages = {
      specification: { phases: ['specify', 'clarify_apply'], gate: 'G2' },
      architecture: { phases: ['architecture_assess', 'architecture_design'], gate: 'G3' },
    } as const;
    for (const stage of omitted) {
      for (const phase of stages[stage].phases) movePhase(doc, phase, 'skip', ['human_skip_or_non_applicability_recorded']);
      if (stage === 'specification') doc.questions = { items: [] };
      doc.gates[stages[stage].gate] = { status: 'NOT_APPLICABLE', ...record, comment: null, rationale: doc.impact?.[stage].rationale ?? '' };
    }
  }

  // The pass limit is an immutable control: policy.yaml's value is a ceiling. Attempts are a default that may be raised to what the policy loader allows.
  const ceilings = { max_implementation_passes: policy.limits.max_implementation_passes, max_job_attempts: MAX_ATTEMPTS_ALLOWED };
  const agentDefaults = options.agentDefaults ?? { model: 'sonnet', call_budget_usd: 2, call_timeout_minutes: 30 };
  const models = [...new Set<string>([...USUAL_MODELS, agentDefaults.model])];
  const preferenceSchema = valuesSchema(ceilings, models);
  const PREFERENCE_KEYS = ['require_documents_viewed', 'iteration_budget_usd', 'max_implementation_passes', 'max_job_attempts', 'agent_model', 'agent_call_budget_usd', 'agent_call_timeout_minutes', 'pipeline_wait_minutes'] as const;

  /** The global values: what an owner stored, else the service's options, else the policy. A stored value that is no longer allowed is ignored. */
  function preferences(): Preferences {
    const stored: Record<string, unknown> = {};
    for (const key of PREFERENCE_KEYS) {
      const raw = sql.getPreference.get(key);
      if (raw) stored[key] = JSON.parse(raw.value);
    }
    const valid: Partial<Preferences> = {};
    for (const key of PREFERENCE_KEYS) {
      const one = preferenceSchema.safeParse({ [key]: stored[key] });
      if (one.success && one.data[key] !== undefined) Object.assign(valid, { [key]: one.data[key] });
    }
    return {
      require_documents_viewed: valid.require_documents_viewed ?? false,
      iteration_budget_usd: valid.iteration_budget_usd ?? options.iterationBudgetUsd ?? 10,
      max_implementation_passes: valid.max_implementation_passes ?? ceilings.max_implementation_passes,
      max_job_attempts: valid.max_job_attempts ?? policy.limits.max_job_attempts,
      agent_model: valid.agent_model ?? agentDefaults.model,
      agent_call_budget_usd: valid.agent_call_budget_usd ?? agentDefaults.call_budget_usd,
      agent_call_timeout_minutes: valid.agent_call_timeout_minutes ?? agentDefaults.call_timeout_minutes,
      pipeline_wait_minutes: valid.pipeline_wait_minutes ?? 3,
    };
  }

  /** What governs one iteration: the values it started with, else the global ones (for an iteration from before it kept its own). */
  function settingsOf(doc: IterationDoc): Preferences {
    return { ...preferences(), ...doc.settings };
  }

  /** Notes the existing source of the part that is built. With both, the backend: that is where a change can go into the service or beside it. */
  function setSource(doc: IterationDoc): void {
    delete doc.source;
    const known = doc.flow === 'brownfield' ? readSources(options.dataDir, doc.workspace_id) : {};
    const builds = doc.scope?.decided_by === 'person' ? doc.scope.builds : 'both';
    const linked = builds === 'both' ? known.backend ?? known.frontend : known[builds];
    if (linked) doc.source = { name: repositoryName(linked.remote), role: linked.role, base: linked.base, commit: linked.commit, files: linked.files, languages: linked.languages, build: linked.build };
  }

  /** Every document of the open gate with whether it has been read in the form it has now. */
  function unreadDocuments(doc: IterationDoc, all = false): { path: string; viewed: boolean }[] {
    if (!doc.gate) return [];
    const seen = sql.viewsOf.all(doc.id);
    const listed = Object.entries(doc.gate.artifact_hashes).map(([path, sha]) => ({ path, viewed: seen.some((v) => v.path === path && v.sha256 === sha) }));
    return all ? listed : listed.filter((d) => !d.viewed);
  }

  function requireDocumentsRead(doc: IterationDoc): void {
    if (!settingsOf(doc).require_documents_viewed) return;
    const unread = unreadDocuments(doc);
    if (unread.length > 0) throw new EngineError('policy', `This service is set to require that the documents of a gate are read before it is approved. Read ${unread.map((d) => d.path).join(', ')} first.`);
  }

  function decide(actor: Actor, doc: IterationDoc, gateId: GateId, decision: Extract<Command, { type: 'decide_gate' }>['decision']): void {
    const open = doc.gate;
    const fixingStaleApproval = decision.action === 'FIX' && doc.state === 'REAPPROVAL_REQUIRED' && doc.reapproval?.gates.some((g) => g.id === gateId);
    if (!fixingStaleApproval && (doc.state !== 'WAITING_GATE' || open?.id !== gateId)) throw new EngineError('conflict', `${gateId} is not the gate awaiting a decision`);
    const rules = policy.gates[gateId];
    const record = { actor_id: actor.id, actor_role: actor.role, timestamp: now() };
    const verified = ['gate_revision_matches'];
    const guidelinesNow = decision.action === 'FIX' || !open ? null : guidelineHashes(doc, gateId);
    if (open && Object.entries(open.artifact_hashes).every(([path, hash]) => artifactUnchanged(path, hash)) && (!guidelinesNow || changedPaths(open.guideline_hashes ?? {}, guidelinesNow).length === 0)) verified.push('gate_inputs_unchanged');

    switch (decision.action) {
      case 'APPROVE':
        requireDocumentsRead(doc);
        if (gateId === 'G0' && doc.baseline?.database === 'other' && !decision.comment?.trim()) throw new EngineError('policy', 'This application does not use Oracle. To approve the baseline, name the approved Oracle migration or compatibility plan in the comment.');
        if (decision.omit?.length) omitStages(doc, gateId, [...new Set(decision.omit)], record);
        move(doc, 'gate_approve', actor, verified, { gate_id: gateId });
        doc.gates[gateId] = { status: 'APPROVED', ...record, comment: decision.comment?.trim() || null, ...(open?.guideline_hashes ? { guideline_hashes: open.guideline_hashes } : {}) };
        // The requirements were approved before the existing code was read. They are written again only if it changes them.
        if (gateId === 'G0' && doc.baseline?.requirements?.affected && doc.phases.requirements.status === 'SUCCEEDED') invalidateFrom(doc, 'requirements');
        break;
      case 'SKIP':
        if (!rules.skippable) throw new EngineError('policy', rules.skip_forbidden_reason ?? `${gateId} cannot be skipped`);
        move(doc, 'gate_skip', actor, [...verified, 'gate_is_skippable', 'skip_record_complete'], { gate_id: gateId });
        doc.gates[gateId] = { status: 'SKIPPED', ...record, comment: null, rationale: decision.rationale, risk: decision.risk, compensating_control: decision.compensating_control };
        break;
      case 'FIX': {
        if (!rules.fix_targets.includes(decision.target_phase)) throw new EngineError('invalid', `${decision.target_phase} is not a valid Fix target for ${gateId}; choose one of ${rules.fix_targets.join(', ')}`);
        const rerunsImplementation = ALL_PHASES.indexOf(decision.target_phase as PhaseName) <= ALL_PHASES.indexOf('implementation');
        if (rerunsImplementation && doc.passes.used >= doc.passes.max) throw new EngineError('policy', `All ${doc.passes.max} implementation passes have been used, and this Fix would need another. Approve what is here or cancel the iteration.`);
        move(doc, 'gate_fix', actor, [...verified, 'comment_present', 'target_phase_valid'], { gate_id: gateId, target_phase: decision.target_phase, comment: decision.comment });
        doc.fix = { gate: gateId, target_phase: decision.target_phase as PhaseName, comment: decision.comment };
        (doc.overrides ??= []).push({ ...doc.fix, ...record });
        doc.reapproval = null;
        break;
      }
    }
    doc.gate = null;
  }

  function tableCommandFor(command: unknown): string | null {
    const c = command as { type?: unknown; decision?: { action?: unknown } } | null;
    switch (c?.type) {
      case 'start': case 'pause': case 'resume': case 'cancel': case 'unblock': return c.type;
      case 'answer': return 'clarifications_answered';
      case 'defer': return 'defer_clarification';
      // Confirming an architecture is an approval-grade decision.
      case 'select_architecture': case 'decide_service': return 'gate_approve';
      // So is allowing more money to be spent.
      case 'raise_budget': return 'gate_approve';
      case 'reapprove': return 'reapprove';
      case 'capture_fix': case 'authorize_new_run': return c.type;
      case 'decide_gate': return c.decision?.action === 'FIX' ? 'gate_fix' : c.decision?.action === 'SKIP' ? 'gate_skip' : 'gate_approve';
      default: return null;
    }
  }

  const gitlab = workspaceGitLab(db, options.gitlab, {
    workspaceName: (id) => {
      const row = sql.getWorkspace.get(id);
      if (!row) throw new EngineError('not_found', `workspace ${id} does not exist`);
      return (JSON.parse(row.doc) as Workspace).name;
    },
    record: (actor, workspaceId, data) => atomically(() => emit({ id: null, workspace_id: workspaceId, revision: 0 }, 'gitlab.provisioned', actor, data, false)),
  });
  /** Where the code of a workspace is, as far as it is known here. */
  function addressesOf(workspaceId: string): { repository_url: string | null; gitlab_project_url: string | null } {
    const project = gitlab.repositories(workspaceId).projects.find((p) => p.role === 'backend')?.web_url ?? null;
    const written = writtenRemote(options.dataDir, workspaceId, 'backend');
    const repository = (written ? withoutCredential(written) : null) ?? readSources(options.dataDir, workspaceId).backend?.remote ?? (project ? `${project}.git` : null);
    return { repository_url: repository, gitlab_project_url: project };
  }
  const catalogue = serviceCatalogue({
    db, now,
    workspace: (id) => {
      const row = sql.getWorkspace.get(id);
      return { name: row ? (JSON.parse(row.doc) as Workspace).name : 'A workspace that is not on this computer', ...addressesOf(id) };
    },
  });
  /** Source a person pointed at is a service that exists already. */
  function catalogueSource(actor: Actor, workspaceId: string, source: NonNullable<Sources['backend']>, contract: { path: string; document: OpenApi } | null): void {
    const name = repositoryName(source.remote).replace(/[\r\n`"<>]+/g, ' ').slice(0, 80) || 'backend';
    const service = catalogue.link({
      workspace_id: workspaceId, name, remote: source.remote, contract: contract ? { document: contract.document, source: 'code' } : null, contract_path: contract?.path ?? null,
      about: `Existing source${source.languages.length > 0 ? `, mostly ${source.languages.join(', ')}` : ''}. Nobody has described what it does yet.`,
    });
    if (service) emit({ id: null, workspace_id: workspaceId, revision: 0 }, 'catalogue.service_added', actor, { service_id: service.id, name: service.name }, false);
  }
  /** The other workspace a repository belongs to, if there is one. */
  function ownerOf(remote: string, except: string): Workspace | null {
    const key = repositoryKey(remote);
    return engine.listWorkspaces().find((w) => w.id !== except && [
      ...Object.values(readSources(options.dataDir, w.id)).map((s) => s.remote),
      ...(['backend', 'frontend'] as const).map((role) => writtenRemote(options.dataDir, w.id, role)),
      ...gitlab.repositories(w.id).projects.map((p) => p.web_url),
    ].some((address) => address && repositoryKey(address) === key)) ?? null;
  }

  const releases = releaseService({
    db,
    iterations: () => sql.listIterations.all().map((r) => JSON.parse(r.doc) as IterationDoc),
    reviewedHeads: (doc) => {
      // Iterations of an older journal, or a simulated one, may have no artifacts at all.
      const artifact = (doc.artifacts as IterationDoc['artifacts'] | undefined)?.verification;
      if (!artifact) return {};
      let bytes: Buffer;
      try {
        bytes = readFileSync(resolveInside(options.dataDir, artifact.path));
      } catch {
        throw new EngineError('conflict', `${doc.id}: its verification report ${artifact.path} cannot be read, so the commits that were reviewed are unknown. Restore the file.`);
      }
      if (sha256(bytes) !== artifact.sha256) throw new EngineError('conflict', `${doc.id}: its verification report ${artifact.path} changed outside the engine, so the commits that were reviewed cannot be trusted. Restore the file.`);
      return parseReviewedHeads(bytes.toString('utf8'));
    },
    profileFor: releaseProfileReader(options.dataDir),
    connect: releaseConnector((id) => gitlab.repositories(id), options.gitlab),
    claim: async (workspaceId) => {
      if (!options.claimWriter) throw new EngineError('policy', 'This service cannot hold the writer lease of a workspace, so it cannot release.');
      try {
        await options.claimWriter(workspaceId);
      } catch (e) {
        if (e instanceof PhaseBlockedError) throw new EngineError('conflict', e.message);
        throw e;
      }
    },
    guard: { assertOpen: assertNotHandedOver, during: whileOccupied },
    emit: (type, workspaceId, actor, revision, data) => emit({ id: null, workspace_id: workspaceId, revision }, type, actor, data, false),
    committed: () => {
      const committed = pending;
      pending = [];
      for (const event of committed) for (const listener of listeners) listener(event);
    },
  });

  /** A shared value as stored, or null. One that no longer fits is treated as absent. */
  function shared<T>(key: string, schema: { safeParse(raw: unknown): { success: true; data: T } | { success: false } }): T | null {
    const row = sql.getPreference.get(key);
    const parsed = row ? schema.safeParse(JSON.parse(row.value)) : null;
    return parsed?.success ? parsed.data : null;
  }

  function plannedPackages(doc: IterationDoc): IterationWork['packages'] {
    // A simulated plan has no packages, and a plan being written or damaged has none that can be shown.
    if (doc.mode !== 'live') return [];
    try {
      return parsePlanBlock(engine.readArtifact(doc.id, 'planning', doc.phases.planning.generation)).map(({ id, title, repository }) => ({ id, title, repository }));
    } catch {
      return [];
    }
  }

  /** Without live mode there are no repositories, so only simulated iterations can be packed and unpacked. */
  const portable = options.portable ?? portability({ dataDir: options.dataDir, configFor: () => ({ repositories: {} }), envFor: () => Promise.resolve({}) });
  const handoffFile = (id: string) => resolveInside(options.dataDir, `handoffs/${id}.json`);
  const workspaceOf = (doc: IterationDoc): Workspace => {
    const row = sql.getWorkspace.get(doc.workspace_id);
    if (!row) throw new EngineError('not_found', `workspace ${doc.workspace_id} does not exist`);
    return JSON.parse(row.doc) as Workspace;
  };
  const journalOf = (id: string): JournalRows => ({ jobs: sql.jobRows.all(id), agent_runs: sql.runs.all(id).filter((r) => r.status !== 'running') as JournalRows['agent_runs'] });

  /** Imports what a handoff file or a package holds. The commits come from `code` when there is any, else from the handoff branch. */
  async function restore(actor: Actor, bundle: HandoffBundle, using: Portability, code?: CodeBundles): Promise<{ iteration_id: string }> {
    const incoming = bundle.iteration;
    if (incoming.policy_hash !== policy.hash) throw new EngineError('policy', 'This iteration was run under a different policy.yaml than the one on this computer. Use the same version on both.');
    /** The iteration this one takes the place of, if there is one that may be replaced. */
    const replaced = (): IterationDoc | null => {
      const row = sql.getIteration.get(incoming.id);
      if (!row) return null;
      const existing = JSON.parse(row.doc) as IterationDoc;
      if (existing.workspace_id !== incoming.workspace_id || existing.created_at !== incoming.created_at) throw new EngineError('conflict', `This computer already has an iteration ${incoming.id} (${existing.title}), and it is not the one in this file`);
      if (existing.state === 'COMPLETED') throw new EngineError('conflict', `${existing.id} is already completed on this computer`);
      if (!existing.handed_off_at && existing.state !== 'CANCELED') throw new EngineError('conflict', `${existing.id} is still open on this computer. Cancel it first if you want to go back to what is in this file`);
      return existing;
    };
    replaced();
    return whileHandingOver(bundle.workspace.id, async () => {
      await using.unpack(bundle, code);
      atomically(() => {
        const existing = replaced();
        if (!sql.getWorkspace.get(bundle.workspace.id)) sql.putWorkspace.run(bundle.workspace.id, JSON.stringify({ ...bundle.workspace, oracle_profile: null, created_at: now() } satisfies Workspace));
        for (const j of bundle.jobs) sql.importJob.run(j.id, incoming.id, j.phase, j.generation, j.status, j.error, j.started_at, j.ended_at);
        for (const r of bundle.agent_runs) sql.importRun.run(r.id, incoming.id, r.phase, r.label, r.status, r.cost_usd, r.error, r.started_at, r.ended_at);
        const doc: IterationDoc = { ...incoming, handed_off_at: null, revision: Math.max(incoming.revision, existing?.revision ?? 0) + 1 };
        emit(doc, 'iteration.imported', actor);
        for (const phase of stagesOf(doc)) if (doc.phases[phase].status === 'RUNNING') interruptPhase(doc, phase, 'the package was exported while this phase was running');
        // What waited for a person still waits. What was working starts again only when a person says so.
        if (WORKING.has(doc.state)) {
          doc.previous_state = doc.state;
          doc.state = 'PAUSED';
          doc.revision += 1;
          emit(doc, 'iteration.paused', actor);
        }
        save(doc);
      });
      return { iteration_id: incoming.id };
    });
  }

  const engine: Engine = {
    policy,
    gitlab,
    releases,
    live: options.liveRunner !== undefined,
    async exportHandoff(actor, iterationId) {
      if (actor.role !== 'owner' && actor.role !== 'operator') throw new EngineError('forbidden', `role ${actor.role} may not hand off an iteration`);
      if (!options.portable) throw new EngineError('policy', 'handoffs need live mode on this service');
      const before = load(iterationId);
      const saved = handoffFile(before.id);
      if (before.handed_off_at) {
        // The same file again: the first response may never have arrived.
        if (existsSync(saved)) return JSON.parse(readFileSync(saved, 'utf8')) as HandoffBundle;
        throw new EngineError('conflict', `${before.id} was already handed off`);
      }
      if ((before.state !== 'PAUSED' && before.state !== 'BLOCKED') || running.has(iterationId)) throw new EngineError('conflict', `${before.id} is not at a safe point to hand off. Pause it first, and wait for any running agent to finish.`);
      const releasing = releases.list().find((r) => r.workspace_id === before.workspace_id && r.state !== 'PUBLISHED' && r.state !== 'CANCELED');
      if (releasing) throw new EngineError('conflict', `Release ${releasing.id} of this workspace is not finished, and it needs this computer to stay the writer. Finish or cancel it first.`);
      return whileHandingOver(before.workspace_id, async () => {
        const bundle = await portable.pack(before, workspaceOf(before), journalOf(iterationId));
        mkdirSync(dirname(saved), { recursive: true });
        await writeFileAtomic(saved, JSON.stringify(bundle));
        atomically(() => {
          const doc = load(iterationId);
          doc.handed_off_at = now();
          doc.revision += 1;
          emit(doc, 'iteration.handed_off', actor);
          save(doc);
        });
        return bundle;
      });
    },

    async importHandoff(actor, value) {
      // Owner only: the file says which gates were approved, and nothing in it proves who approved them.
      if (actor.role !== 'owner') throw new EngineError('forbidden', `role ${actor.role} may not import a handoff`);
      if (!options.portable) throw new EngineError('policy', 'handoffs need live mode on this service');
      return restore(actor, options.portable.read(value), options.portable);
    },
    async importPackage(actor, bytes) {
      // Owner only, for the same reason as a handoff.
      if (actor.role !== 'owner') throw new EngineError('forbidden', `role ${actor.role} may not import a package`);
      const { state, code } = openPackage(bytes);
      return restore(actor, portable.read(state), portable, code);
    },

    preferences,
    setPreferences(actor, patch) {
      if (actor.role !== 'owner') throw new EngineError('forbidden', `role ${actor.role} may not change settings`);
      const parsed = preferenceSchema.safeParse(patch);
      if (!parsed.success) throw new EngineError('invalid', parsed.error.issues.map((i) => `${i.path.join('.') || 'settings'}: ${i.message}`).join('; '));
      const before = preferences();
      const changes: Record<string, { was: unknown; now: unknown }> = {};
      for (const key of PREFERENCE_KEYS) {
        const now = parsed.data[key];
        if (now !== undefined && now !== before[key]) changes[key] = { was: before[key], now };
      }
      if (Object.keys(changes).length === 0) return before;
      atomically(() => {
        for (const [key, change] of Object.entries(changes)) sql.putPreference.run(key, JSON.stringify(change.now));
        emit({ id: null, workspace_id: '*', revision: 0 }, 'settings.changed', actor, { changes }, false);
      });
      return preferences();
    },
    gateViews(iterationId) {
      const doc = load(iterationId);
      return { required: settingsOf(doc).require_documents_viewed, gate: doc.gate?.id ?? null, documents: unreadDocuments(doc, true) };
    },
    recordGateView(actor, iterationId, path) {
      if (actor.role === 'engine' || actor.role === 'worker') throw new EngineError('forbidden', `role ${actor.role} may not record that a document was read`);
      const doc = load(iterationId);
      if (!doc.gate) throw new EngineError('conflict', `${doc.id} has no gate waiting for a decision, so there is nothing to read for one`);
      const sha = doc.gate.artifact_hashes[path];
      if (sha === undefined) throw new EngineError('invalid', `${path} is not one of the documents of ${doc.gate.id}`);
      if (sql.viewsOf.all(doc.id).some((v) => v.path === path && v.sha256 === sha)) return;
      atomically(() => {
        sql.putView.run(doc.id, path, sha, actor.id, now());
        emit(doc, 'gate.document_viewed', actor, { gate_id: doc.gate?.id ?? null, path, sha256: sha });
      });
    },

    settings() {
      return {
        iteration_budget_usd: preferences().iteration_budget_usd,
        bounds: {
          iteration_budget_usd: BUDGET_BOUNDS,
          max_implementation_passes: { min: 1, max: ceilings.max_implementation_passes },
          max_job_attempts: { min: 1, max: ceilings.max_job_attempts },
          agent_models: models,
          agent_call_budget_usd: AGENT_BOUNDS.call_budget_usd,
          agent_call_timeout_minutes: AGENT_BOUNDS.call_timeout_minutes,
          pipeline_wait_minutes: AGENT_BOUNDS.pipeline_wait_minutes,
        },
        guidelines: loadGuidelines(guidelinesDir, STAGES).map(({ path, sha256: hash }) => ({ path, sha256: hash })),
      };
    },

    manualFixStatus(iterationId) {
      const doc = load(iterationId);
      return options.manualFix ? options.manualFix.status(doc.workspace_id, doc.id) : Promise.resolve([]);
    },
    async publishManualFix(actor, iterationId) {
      const { doc, service } = manualFixGuard(actor, iterationId, 'publish');
      return whileOccupied(doc.workspace_id, async () => {
        const result = await service.publish(doc.workspace_id, doc.id);
        atomically(() => emit(doc, 'manual_fix.published', actor, { repositories: result.map((r) => ({ role: r.role, branch: r.branch, head: r.local_head })) }));
        return result;
      });
    },
    async importManualFix(actor, iterationId) {
      const { doc, service } = manualFixGuard(actor, iterationId, 'import');
      return whileOccupied(doc.workspace_id, async () => {
        const result = await service.importRemote(doc.workspace_id, doc.id);
        atomically(() => emit(doc, 'manual_fix.imported', actor, { repositories: result.map((r) => ({ role: r.role, from: r.from, to: r.to, commits: r.commits.map((c) => ({ sha: c.sha, author: c.author, title: c.title })) })) }));
        return result;
      });
    },

    changes(iterationId) {
      const doc = load(iterationId);
      if (doc.mode !== 'live') return Promise.resolve(simulatedChanges(doc));
      return options.changes ? options.changes(doc.workspace_id, doc.id) : Promise.resolve([]);
    },

    work(iterationId) {
      const doc = load(iterationId);
      return { budget: budgetOf(doc), runs: sql.runs.all(doc.id), attempts: sql.jobRows.all(doc.id), packages: plannedPackages(doc) };
    },

    artifacts(iterationId) {
      const doc = load(iterationId);
      const dir = resolveInside(options.dataDir, `artifacts/${doc.id}`);
      if (!existsSync(dir)) return [];
      const versions: ArtifactVersion[] = [];
      for (const name of readdirSync(dir)) {
        const match = /^([a-z_]+)\.g(\d+)\.md$/.exec(name);
        const phase = ALL_PHASES.find((p) => p === match?.[1]);
        if (!match || !phase) continue;
        const path = `artifacts/${doc.id}/${name}`;
        versions.push({ phase, generation: Number(match[2]), path, current: doc.artifacts[phase]?.path === path });
      }
      return versions.sort((a, b) => ALL_PHASES.indexOf(a.phase) - ALL_PHASES.indexOf(b.phase) || a.generation - b.generation);
    },
    readArtifact(iterationId, phase, generation) {
      // Only paths that the listing produced can be read, so the arguments never become a path.
      const version = engine.artifacts(iterationId).find((v) => v.phase === phase && v.generation === generation);
      if (!version) throw new EngineError('not_found', 'that artifact version does not exist');
      return readFileSync(resolveInside(options.dataDir, version.path), 'utf8');
    },

    createWorkspace(actor, input, meta) {
      if (actor.role !== 'owner' && actor.role !== 'operator') throw new EngineError('forbidden', `role ${actor.role} may not create a workspace`);
      const parsed = CreateWorkspaceInput.safeParse(input);
      if (!parsed.success) throw new EngineError('invalid', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      return once(meta.idempotency_key, ['createWorkspace', actor, parsed.data], () => {
        const workspace: Workspace = { id: randomUUID(), name: parsed.data.name, oracle_profile: parsed.data.oracle_profile ?? null, created_at: now() };
        sql.putWorkspace.run(workspace.id, JSON.stringify(workspace));
        emit({ id: null, workspace_id: workspace.id, revision: 0 }, 'workspace.created', actor, { name: workspace.name });
        return workspace;
      });
    },

    createIteration(actor, input, meta) {
      requireRole(actor, 'provision');
      const parsed = CreateIterationInput.safeParse(input);
      if (!parsed.success) throw new EngineError('invalid', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      const bounds = parsed.data.limits ? preferenceSchema.safeParse(parsed.data.limits) : null;
      if (bounds && !bounds.success) throw new EngineError('invalid', bounds.error.issues.map((i) => `limits.${i.path.join('.')}: ${i.message}`).join('; '));
      if (parsed.data.mode === 'live' && !options.liveRunner) throw new EngineError('invalid', NO_LIVE_RUNNER);
      return once(meta.idempotency_key, ['createIteration', actor, parsed.data], () => {
        if (!sql.getWorkspace.get(parsed.data.workspace_id)) throw new EngineError('not_found', `workspace ${parsed.data.workspace_id} does not exist`);
        assertNotHandedOver(parsed.data.workspace_id);
        const at = now();
        const { defect, limits, builds, service_id, ...input } = parsed.data;
        const offered = catalogue.offeredTo(input.mode);
        const named = service_id === undefined ? undefined : offered.find((s) => s.id === service_id);
        if (service_id !== undefined && !named) throw new EngineError('not_found', `service ${service_id} is not in the catalogue for a ${input.mode} iteration`);
        // Where a defect is, is a fact and no advice.
        const settled = named && input.flow === 'defect_fix' ? named : undefined;
        // Nothing to compare with, or no service involved: then there is nothing to advise on.
        const compares = builds !== 'frontend' && offered.length > 0 && !settled;
        const base = preferences();
        const settings: Preferences = {
          require_documents_viewed: limits?.require_documents_viewed ?? base.require_documents_viewed,
          iteration_budget_usd: limits?.iteration_budget_usd ?? base.iteration_budget_usd,
          max_implementation_passes: limits?.max_implementation_passes ?? base.max_implementation_passes,
          max_job_attempts: limits?.max_job_attempts ?? base.max_job_attempts,
          agent_model: limits?.agent_model ?? base.agent_model,
          agent_call_budget_usd: limits?.agent_call_budget_usd ?? base.agent_call_budget_usd,
          agent_call_timeout_minutes: limits?.agent_call_timeout_minutes ?? base.agent_call_timeout_minutes,
          pipeline_wait_minutes: limits?.pipeline_wait_minutes ?? base.pipeline_wait_minutes,
        };
        const doc: IterationDoc = {
          id: `I-${String((sql.lastIteration.get()?.n ?? 0) + 1).padStart(4, '0')}`,
          ...input,
          ...(defect ? { defect } : {}),
          ...(builds ? { scope: { builds, decided_by: 'person', reason: 'Chosen when the iteration was created.' } } : {}),
          state: 'DRAFT', previous_state: null, revision: 0, waiting_for: null,
          phases: Object.fromEntries(phasesOf(parsed.data.flow, compares).map((p) => [p, freshPhase()])) as IterationDoc['phases'],
          passes: { used: 0, max: settings.max_implementation_passes, current_counted: false },
          settings,
          gate: null, gates: {}, questions: null, architecture: null, artifacts: {}, fix: null, blocker: null,
          policy_hash: policy.hash, created_at: at, updated_at: at,
        };
        if (named && !settled) doc.preferred_service = named.id;
        if (builds !== 'frontend' && offered.length === 0) doc.first_service = true;
        if (settled) {
          const rationale = 'It was named as the service with the defect when the iteration was created.';
          const advice: ServiceFit = { action: 'enhance', service_id: settled.id, new_name: null, rationale, considered: [], existing_endpoints: [], new_endpoints: [], coverage: [], follow_ups: [], questions: [] };
          const result = decideService({ action: 'enhance', service_id: settled.id }, advice, offered, doc.workspace_id);
          if (!result.ok) throw new EngineError('invalid', result.message);
          moveToService(doc, result.choice);
          doc.service = { recommendation: advice, decision: { ...result.choice, actor_id: actor.id, timestamp: at } };
        }
        setSource(doc);
        move(doc, 'provision', actor, [], { settings, overridden: Object.keys(limits ?? {}) });
        move(doc, 'provisioned', ENGINE_ACTOR, ['resources_verified']);
        save(doc);
        return { job_id: randomUUID(), iteration_id: doc.id, revision: doc.revision };
      });
    },

    execute(actor, iterationId, rawCommand, meta) {
      const tableCommand = tableCommandFor(rawCommand);
      if (!tableCommand) throw new EngineError('invalid', 'unknown command type');
      requireRole(actor, tableCommand);
      const parsed = Command.safeParse(rawCommand);
      if (!parsed.success) throw new EngineError('invalid', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      const envelope = MutationEnvelope.safeParse(meta);
      if (!envelope.success) throw new EngineError('invalid', envelope.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      const { idempotency_key, expected_revision } = envelope.data;
      const accepted = once(idempotency_key, ['execute', actor, iterationId, parsed.data, expected_revision], () => {
        const doc = load(iterationId);
        if (doc.revision !== expected_revision) throw new EngineError('conflict', `this iteration has changed since you loaded it (expected revision ${expected_revision}, now ${doc.revision})`);
        if (doc.handed_off_at) throw new EngineError('conflict', `${doc.id} was handed off to another computer. Import a handoff from there to work on it here again.`);
        assertNotHandedOver(doc.workspace_id);
        apply(actor, doc, parsed.data);
        save(doc);
        return { job_id: randomUUID(), iteration_id: doc.id, revision: doc.revision };
      });
      if (parsed.data.type === 'cancel') running.get(iterationId)?.abort();
      return accepted;
    },

    getIteration: load,
    listIterations: () => sql.listIterations.all().map((r) => JSON.parse(r.doc) as IterationDoc),
    listWorkspaces: () => sql.listWorkspaces.all().map((r) => JSON.parse(r.doc) as Workspace),
    readiness(workspaceId) {
      const row = sql.getWorkspace.get(workspaceId);
      if (!row) throw new EngineError('not_found', `workspace ${workspaceId} does not exist`);
      const workspace = JSON.parse(row.doc) as Workspace;
      return oracleReadiness(workspace.oracle_profile, workspace.oracle_check ?? null);
    },
    connections() {
      const workspaces = engine.listWorkspaces();
      const latest = workspaces.filter((w) => w.oracle_profile).at(-1)?.oracle_profile;
      return {
        gitlab: shared('shared.gitlab', SharedGitLab),
        oracle: shared('shared.oracle', SharedOracle),
        suggested: {
          gitlab_url: workspaces.map((w) => gitlab.repositories(w.id).base_url).filter((url) => url !== null).at(-1) ?? null,
          oracle: latest ? { oracle_version: latest.oracle_version, service_name: latest.service_name, environment: latest.environment, ...(latest.url && ORACLE_URL.test(latest.url) ? { url: latest.url } : {}) } : null,
        },
        workspaces_with_database: workspaces.filter((w) => w.oracle_profile).length,
      };
    },
    setConnections(actor, raw) {
      if (actor.role !== 'owner') throw new EngineError('forbidden', `role ${actor.role} may not change the shared connections`);
      const parsed = ConnectionsPatch.safeParse(raw);
      if (!parsed.success) throw new EngineError('invalid', parsed.error.issues.map((i) => `${i.path.join('.') || 'connections'}: ${i.message}`).join('; '));
      const { gitlab: server, oracle } = parsed.data;
      let base_url = '';
      if (server) {
        try {
          base_url = parseBaseUrl(server.base_url);
        } catch (e) {
          throw new EngineError('invalid', e instanceof Error ? e.message : String(e));
        }
      }
      atomically(() => {
        if (server) {
          sql.putPreference.run('shared.gitlab', JSON.stringify({ ...server, base_url }));
          emit({ id: null, workspace_id: '*', revision: 0 }, 'connections.gitlab_changed', actor, { base_url, parent_group: server.parent_group }, false);
        }
        if (oracle) {
          sql.putPreference.run('shared.oracle', JSON.stringify(oracle));
          emit({ id: null, workspace_id: '*', revision: 0 }, 'connections.oracle_changed', actor, { ...oracle }, false);
          for (const workspace of engine.listWorkspaces()) {
            const profile = workspace.oracle_profile;
            if (!profile || (profile.oracle_version === oracle.oracle_version && profile.service_name === oracle.service_name && profile.environment === oracle.environment && profile.url === oracle.url)) continue;
            // An address that is no longer shared must not stay behind on the workspace.
            storeProfile(actor, workspace.id, { schema_version: 1, profile_id: profile.profile_id, schema_ref: profile.schema_ref, credential_ref: profile.credential_ref, ...oracle });
          }
        }
      });
      return engine.connections();
    },
    sources(workspaceId) {
      if (!sql.getWorkspace.get(workspaceId)) throw new EngineError('not_found', `workspace ${workspaceId} does not exist`);
      return readSources(options.dataDir, workspaceId);
    },
    services: () => catalogue.list(),
    service: (id) => catalogue.detail(id),
    serviceContract(id, version) {
      const { contract } = catalogue.detail(id);
      if (version !== undefined) return catalogue.contractVersion(id, version);
      if (!contract) throw new EngineError('not_found', 'this service has no API contract yet');
      return contract;
    },
    editService(actor, id, input) {
      if (actor.role !== 'owner' && actor.role !== 'operator') throw new EngineError('forbidden', `role ${actor.role} may not change the service catalogue`);
      return atomically(() => {
        const service = catalogue.edit(id, input, actor.id);
        emit({ id: null, workspace_id: service.workspace_id, revision: 0 }, 'catalogue.service_edited', actor, { service_id: service.id, name: service.name }, false);
        return catalogue.detail(id);
      });
    },
    async linkSource(actor, workspaceId, raw) {
      if (actor.role !== 'owner' && actor.role !== 'operator') throw new EngineError('forbidden', `role ${actor.role} may not choose the existing source`);
      if (!sql.getWorkspace.get(workspaceId)) throw new EngineError('not_found', `workspace ${workspaceId} does not exist`);
      const parsed = SourceInput.safeParse(raw);
      if (!parsed.success) throw new EngineError('invalid', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      const report = await inspectSource(parsed.data);
      const source = { path: report.path, remote: report.remote, role: report.role, base: report.base, commit: report.commit, files: report.files, languages: report.languages, build: report.build };
      const contract = source.role === 'backend' ? await readContract(report.path, report.commit) : null;
      return whileOccupied(workspaceId, async () => {
        const owned = ownerOf(source.remote, workspaceId);
        if (owned) throw new EngineError('conflict', `This project belongs to the workspace ${owned.name}. A repository belongs to one workspace, so start the work there.`);
        const before = readSources(options.dataDir, workspaceId)[source.role];
        const open = engine.listIterations().find((i) => i.workspace_id === workspaceId && i.mode === 'live' && i.state !== 'COMPLETED' && i.state !== 'CANCELED');
        if (open && before && (before.remote !== source.remote || before.base !== source.base)) throw new EngineError('conflict', `${open.id} is still working on ${before.remote}. Finish or cancel it before you choose another source.`);
        await writeSource(options.dataDir, workspaceId, source);
        atomically(() => {
          emit({ id: null, workspace_id: workspaceId, revision: 0 }, 'source.linked', actor, { role: source.role, remote: source.remote, base: source.base });
          if (source.role === 'backend') catalogueSource(actor, workspaceId, source, contract);
        });
        const written = writtenRemote(options.dataDir, workspaceId, source.role);
        return written && written !== source.remote ? { ...report, warnings: [...report.warnings, `config/workspaces/${workspaceId}.json names another ${source.role} repository, ${withoutCredential(written)}, and live work uses that one. Take the remote out of the file to use this source.`] } : report;
      });
    },
    linkWorkspaceDatabase(actor, workspaceId, raw) {
      const parsed = WorkspaceDatabase.safeParse(raw);
      if (!parsed.success) throw new EngineError('invalid', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      const database = shared('shared.oracle', SharedOracle);
      if (!database) throw new EngineError('policy', 'No Oracle database is shared yet. An owner adds it once in Settings.');
      const row = sql.getWorkspace.get(workspaceId);
      if (!row) throw new EngineError('not_found', `workspace ${workspaceId} does not exist`);
      const workspace = JSON.parse(row.doc) as Workspace;
      const credential_ref = parsed.data.credential_ref ?? workspace.oracle_profile?.credential_ref;
      if (!credential_ref) throw new EngineError('invalid', 'credential_ref: say where the password is kept');
      const slug = workspace.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'workspace';
      return engine.linkOracleProfile(actor, workspaceId, { schema_version: 1, profile_id: `${slug}-${database.environment}`, ...database, schema_ref: parsed.data.schema_ref, credential_ref });
    },
    async exportPackage(actor, iterationId) {
      if (actor.role === 'engine' || actor.role === 'worker') throw new EngineError('forbidden', `role ${actor.role} may not export a package`);
      const doc = load(iterationId);
      const documents = engine.artifacts(iterationId).filter((v) => v.current)
        .map((v) => ({ phase: v.phase, generation: v.generation, content: engine.readArtifact(iterationId, v.phase, v.generation) }));
      const workspace = workspaceOf(doc);
      const { bundle, code } = await portable.snapshot(doc, workspace, journalOf(iterationId));
      // One that was handed off travels with the very file it was handed off with.
      const saved = handoffFile(doc.id);
      const state = doc.handed_off_at && existsSync(saved) ? JSON.parse(readFileSync(saved, 'utf8')) as HandoffBundle : bundle;
      return buildPackage({ dataDir: options.dataDir, doc, workspace: workspace.name, documents, state, code, sample: hasSimulatedCode(doc) ? simulatedFiles(doc) : [] });
    },
    linkOracleProfile(actor, workspaceId, input) {
      if (actor.role !== 'owner' && actor.role !== 'operator') throw new EngineError('forbidden', `role ${actor.role} may not link an Oracle database`);
      const parsed = OracleProfileRef.safeParse(input);
      if (!parsed.success) throw new EngineError('invalid', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      return atomically(() => {
        storeProfile(actor, workspaceId, parsed.data);
        return oracleReadiness(parsed.data, null);
      });
    },
    async runOracleCheck(actor, workspaceId) {
      if (actor.role !== 'owner' && actor.role !== 'operator') throw new EngineError('forbidden', `role ${actor.role} may not run the Oracle check`);
      const row = sql.getWorkspace.get(workspaceId);
      if (!row) throw new EngineError('not_found', `workspace ${workspaceId} does not exist`);
      const profile = (JSON.parse(row.doc) as Workspace).oracle_profile;
      if (!profile) throw new EngineError('invalid', 'This workspace has no Oracle database linked, so there is nothing to test.');
      if (profile.url && !ORACLE_URL.test(profile.url)) throw new EngineError('invalid', 'The stored address of the database is not a plain host, port and service. Enter it again in Settings, without a user name or password.');
      if (!options.oracleCheck) throw new EngineError('invalid', 'The Oracle test is not available on this service.');
      const { oracleCheck } = options;
      const changes = oracleChanges.get(workspaceId);
      return whileOccupied(workspaceId, async () => {
        const outcome = await oracleCheck(workspaceId, profile);
        const check = { passed: outcome.passed, checked_at: now(), profile_id: profile.profile_id, detail: outcome.detail };
        atomically(() => {
          // Read again: the workspace may have changed while the check ran.
          const current = JSON.parse((sql.getWorkspace.get(workspaceId) ?? row).doc) as Workspace;
          if (oracleChanges.get(workspaceId) !== changes) throw new EngineError('conflict', 'The Oracle database of this workspace was changed while the check was running. Run the check again.');
          sql.updateWorkspace.run(JSON.stringify({ ...current, oracle_check: check }), workspaceId);
          emit({ id: null, workspace_id: workspaceId, revision: 0 }, 'oracle.checked', actor, { passed: check.passed, profile_id: check.profile_id });
        });
        return oracleReadiness(profile, check);
      });
    },
    events: (after, limit = 1000) =>
      sql.events.all(after, limit).map((r) => ({
        schema_version: 1, id: r.id, type: r.type, occurred_at: r.occurred_at, workspace_id: r.workspace_id, iteration_id: r.iteration_id,
        actor: { id: r.actor_id, role: r.actor_role }, revision: r.revision, simulated: r.simulated === 1,
        data: JSON.parse(r.data) as Record<string, unknown>,
      })),
    onEvent(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    async step() {
      for (const doc of engine.listIterations()) {
        // Its phase is in progress in another call to step().
        if (running.has(doc.id) || handingOver.has(doc.workspace_id)) continue;
        const action = nextAction(doc);
        if (action.kind === 'idle') continue;
        if (action.kind === 'run') await runPhase(doc.id, action.phase);
        else applyNonPhaseAction(doc.id, action);
        return true;
      }
      return false;
    },
    async runUntilIdle() {
      // Bounded: a full flow is well under this, so hitting it means a scheduling bug.
      for (let i = 0; i < 2000; i++) if (closed || !(await engine.step())) return;
      throw new Error('scheduler did not reach an idle state');
    },
    close() {
      closed = true;
      for (const controller of running.values()) controller.abort();
      listeners.clear();
      db.close();
    },
  };

  try {
    recover();
  } catch (e) {
    db.close();
    throw e;
  }
  return engine;
}
