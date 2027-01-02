/** Shapes returned by the control API. The UI does not import engine code. */
export type IterationState =
  | 'DRAFT' | 'PROVISIONING' | 'READY' | 'RUNNING' | 'WAITING_CLARIFICATION' | 'WAITING_GATE'
  | 'FIX_REQUESTED' | 'REAPPROVAL_REQUIRED' | 'PAUSED' | 'BLOCKED' | 'MANUAL_FIX_REQUIRED'
  | 'VERIFYING' | 'MR_OPEN' | 'MERGING' | 'MERGED' | 'COMPLETED' | 'CANCELED';
export type PhaseName =
  | 'service_fit' | 'discovery' | 'requirements' | 'service_check' | 'specify' | 'clarify_apply' | 'architecture_assess' | 'architecture_design'
  | 'planning' | 'implementation' | 'verification' | 'merge';
export type PhaseStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'BLOCKED' | 'SKIPPED' | 'STALE';
export type GateId = 'G0' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5';
export type Role = 'owner' | 'approver' | 'operator' | 'viewer' | 'engine' | 'worker';

/** The built page of an iteration at its last review, or why it cannot be opened. */
export interface PreviewPage {
  commit: string;
  problem: string | null;
}

export interface Actor {
  id: string;
  role: Role;
}
export interface Option {
  id: string;
  label: string;
  fits: string;
  tradeoff: string;
}
export interface Recommendation {
  simulated: boolean;
  requirements_revision: string;
  missing_information: string[];
  /** The backend parts are absent when no backend is built, and the frontend when none is built. */
  backend?: { recommended: string; rationale: string; evidence: string[]; options: Option[]; dependency_rules: string[] };
  topology?: { recommended: string; rationale: string; options: Option[] };
  patterns?: { recommended: string[]; options: Option[] };
  frontend?: { recommended: string; rationale: string; evidence: string[]; options: Option[]; dependency_rules: string[] };
}
export interface SelectionInput {
  backend?: { organization: string; topology: string; optional_patterns: string[] };
  frontend?: { organization: string };
  rationale?: string;
}
export interface Question {
  id: string;
  question: string;
  context: string;
  options: string[];
  recommended: string;
  answer: { text: string; actor_id: string; timestamp: string } | null;
}
export type Builds = 'both' | 'backend' | 'frontend';
export type DataNeed = 'none' | 'new' | 'existing';
/** A clone of an existing GitLab project on this computer. It is only read. */
export interface Source {
  path: string;
  remote: string;
  role: 'backend' | 'frontend';
  base: string;
  commit: string;
  files: number;
  languages: string[];
  build: string[];
}
export type Sources = Partial<Record<Source['role'], Source>>;
export type SourceReport = Source & { warnings: string[] };
interface Phase { status: PhaseStatus; generation: number; error: string | null }
export interface ServiceFit {
  /** `unsure` comes only from the first look, before there are requirements. */
  action: 'enhance' | 'new' | 'none' | 'unsure';
  service_id: string | null;
  new_name: string | null;
  rationale: string;
  considered: { service_id: string; reason: string }[];
  existing_endpoints?: string[];
  new_endpoints?: string[];
  coverage?: { requirement: string; fit: 'has' | 'adds' | 'elsewhere'; note: string }[];
  follow_ups?: { service_id: string | null; title: string; reason: string }[];
}
export interface ServiceDecision {
  action: Exclude<ServiceFit['action'], 'unsure'>;
  service?: { id: string; name: string; workspace_id: string };
  name?: string;
  reason: string | null;
  followed_advice: boolean;
  actor_id: string;
  timestamp: string;
}
export interface ServiceDecisionInput { action: ServiceDecision['action']; service_id?: string; name?: string; reason?: string }
/** A service in the catalogue. The addresses hold no user name or password. */
export interface Service {
  id: string;
  revision: number;
  name: string;
  description: string;
  capabilities: string[];
  security: string;
  directory: string;
  contract_path: string;
  workspace_id: string;
  workspace_name: string;
  simulated: boolean;
  repository_url: string | null;
  gitlab_project_url: string | null;
  urls: { name: string; url: string }[];
  history: { change: 'created' | 'extended' | 'linked' | 'edited'; at: string; iteration_id: string | null; title: string }[];
  endpoints: { method: string; path: string; summary: string }[];
  security_schemes: string[];
  servers: string[];
  contract_version: number | null;
  updated_at: string;
}
export interface ServiceDetail extends Service {
  /** An OpenAPI 3 document. */
  contract: Record<string, unknown> | null;
  versions: { version: number; source: 'code' | 'design' | 'person'; iteration_id: string | null; created_at: string }[];
}
export interface ServiceEdit {
  expected_revision: number;
  name?: string;
  description?: string;
  security?: string;
  urls?: { name: string; url: string }[];
  repository_url?: string | null;
  gitlab_project_url?: string | null;
  contract?: string;
}
export interface Iteration {
  /** The limits and review rule this iteration started with. */
  settings?: Preferences;
  id: string;
  workspace_id: string;
  title: string;
  flow: 'feature' | 'defect_fix' | 'brownfield';
  requirements: string;
  /** What is built, and whether data is kept. Absent until the requirements are written, unless a person chose it. */
  scope?: { builds: Builds; decided_by: 'requirements' | 'person'; reason: string; because?: { backend?: string; frontend?: string }; data?: { need: DataNeed; because: string; decided_by: 'requirements' | 'person' } };
  /** What a stage found wrong with something approved before it. Its gate can then only go back. */
  correction?: { gate: GateId; target_phase: 'requirements'; comment: string } | null;
  state: IterationState;
  previous_state: IterationState | null;
  revision: number;
  waiting_for: 'questions' | 'architecture_questions' | 'architecture_selection' | 'service_questions' | 'service_decision' | 'existing_tables' | 'build_setup' | null;
  /** Work on data that exists already: whether its tables were read and approved. */
  tables?: { shared: SharedUse; found: { fingerprint: string } | null; approved: { fingerprint: string; names: string[] } | null };
  /** What the design, or the plan of work without one, changes in tables that were there before. */
  table_changes?: { phase: 'architecture_design' | 'planning'; changes: { table: string; change: string; why: string }[] } | null;
  /** Live only: whether what the build needs was in place. */
  setup?: { ready_for: number | null; asked: boolean };
  /** The architect's advice about the service the work belongs in, and what a person decided. */
  service?: {
    recommendation: ServiceFit;
    decision: ServiceDecision | null;
    /** The first look, before there were requirements, and what it had to ask. */
    first?: ServiceFit;
    questions?: Question[];
    /** The decision that the approved requirements speak against. */
    earlier?: ServiceDecision;
    /** The baseline was added because existing code is extended. */
    adds_baseline?: boolean;
  };
  /** There was no service to compare with when it was created. */
  first_service?: boolean;
  phases: Record<Exclude<PhaseName, 'service_fit' | 'service_check' | 'discovery'>, Phase> & { service_fit?: Phase; service_check?: Phase; discovery?: Phase };
  passes: { used: number; max: number };
  /** The earlier pass whose failures have all come back in the last one. */
  repeats_pass?: number | null;
  mode?: 'simulated' | 'live';
  findings?: string | null;
  gate: { id: GateId; opened_at: string; artifact_hashes: Record<string, string> } | null;
  gates: Partial<Record<GateId, { status: 'APPROVED' | 'SKIPPED' | 'NOT_APPLICABLE'; actor_id: string; timestamp: string; comment: string | null; rationale?: string; artifact_hashes?: Record<string, string> }>>;
  impact?: Record<'specification' | 'architecture', { affected: boolean; rationale: string }> | null;
  inherited_architecture?: { iteration_id: string } | null;
  baseline?: { database: 'oracle' | 'none' | 'other' | 'unknown' } | null;
  questions: { items: Question[] } | null;
  architecture_questions?: Question[] | null;
  architecture: { recommendation: Recommendation; selection: unknown } | null;
  blocker: string | null;
  reapproval?: { gates: { id: GateId; changed: string[] }[] } | null;
  handed_off_at?: string | null;
  updated_at: string;
}
export interface Settings {
  iteration_budget_usd: number;
  bounds: SettingBounds;
  live: boolean;
  guidelines: { path: string; sha256: string }[];
  toolchain: Record<string, string>;
}
export interface Preferences {
  require_documents_viewed: boolean;
  iteration_budget_usd: number;
  max_implementation_passes: number;
  max_job_attempts: number;
  agent_model: string;
  agent_call_budget_usd: number;
  agent_call_timeout_minutes: number;
  pipeline_wait_minutes: number;
}
export interface SettingBounds {
  iteration_budget_usd: { min: number; max: number };
  max_implementation_passes: { min: number; max: number };
  max_job_attempts: { min: number; max: number };
  agent_models: string[];
  agent_call_budget_usd: { min: number; max: number };
  agent_call_timeout_minutes: { min: number; max: number };
  pipeline_wait_minutes: { min: number; max: number };
}
export type ResultValue = 'shown' | 'failed' | 'unknown';
export interface RequirementResult {
  requirement_id: string;
  value: ResultValue;
  reason: string;
  checks: { repository: 'backend' | 'frontend'; name: string; place: string; passed: boolean; failed_on_broken_code: boolean | null }[];
  set_by: 'engine' | { actor_id: string; note: string };
  at: string;
}
export interface RequirementResults {
  /** False for practice runs and for iterations from before this was asked. */
  recorded: boolean;
  current: (RequirementResult & { text: string; broken_when: string })[];
  history: RequirementResult[];
}
export interface GateViews {
  required: boolean;
  gate: string | null;
  documents: { path: string; viewed: boolean }[];
}
/** One thing the build of a live iteration needs. */
export type SharedUse = 'yes' | 'no' | 'unknown';
export interface ExistingTable {
  name: string;
  columns: { name: string; type: string; nullable: boolean }[];
  primary_key: string[];
  unique: { name: string; columns: string[] }[];
  foreign_keys: { name: string; columns: string[]; references: string }[];
}
/** The structure of an existing schema as it was read last. Never a row of it. */
export interface TablesView {
  shared: SharedUse;
  fingerprint: string;
  read_at: string;
  structure: { schema: string; tables: ExistingTable[] };
  approved: boolean;
  differences: string[];
  migrations: string | null;
}
export interface SetupRow {
  id: string;
  group: 'projects' | 'database' | 'checks';
  fix: 'gitlab' | 'checks' | 'database' | 'tables' | 'look';
  role?: 'backend' | 'frontend';
  ok: boolean;
  label: string;
  detail: string;
}
export interface ChecksInput {
  install: string[][];
  checks: string[][];
  place: { kind: 'container'; image: string; runtime: 'docker' | 'podman' } | { kind: 'this_computer' };
}
export interface ChecksView {
  role: 'backend' | 'frontend';
  remote: string | null;
  answer: ChecksInput | null;
  decided_by: 'person' | 'file' | null;
  proposal: ChecksInput;
}
export interface IterationWork {
  budget: { limit_usd: number; spent_usd: number; reserved_usd?: number };
  runs: { id: string; phase: PhaseName; label: string; status: 'running' | 'succeeded' | 'failed' | 'interrupted'; cost_usd: number; error: string | null; started_at?: string; ended_at?: string | null }[];
  attempts: { id: string; phase: PhaseName; status: 'succeeded' | 'failed' | 'interrupted'; error: string | null; started_at: string; ended_at?: string | null }[];
  packages?: { id: string; title: string; repository: 'backend' | 'frontend' }[];
}
export interface RepositoryChange {
  role: 'backend' | 'frontend';
  base: string;
  head: string;
  files: { status: string; path: string }[];
  diff: string;
  truncated: boolean;
}
export interface ManualFixRepository {
  role: 'backend' | 'frontend';
  branch: string;
  local_head: string;
  remote_head: string | null;
  state: 'unpublished' | 'in_sync' | 'remote_changed';
  web: { project: string; branch: string; edit: string; ide: string } | null;
}
export interface ManualFixImport {
  role: 'backend' | 'frontend';
  from: string;
  to: string;
  commits: { sha: string; author: string; title: string }[];
}
/** One file Spec Kit wrote, by its place in the folder of the iteration. */
export interface SpecKitFile { id: string; kind: string; file: string; path: string }
export interface ArtifactVersion {
  phase: PhaseName;
  generation: number;
  path: string;
  current: boolean;
}
export interface Repositories {
  base_url: string | null;
  group_id: number | null;
  group_path?: string | null;
  projects: { role: string; project_id: number; path?: string | null; web_url?: string | null }[];
  complete: boolean;
}
export interface ProvisionInput {
  base_url: string;
  parent_group: string;
  group: string;
  create_group_if_missing: boolean;
  projects: { role: 'orchestration' | 'frontend' | 'backend'; path: string; bind_path?: string }[];
}
export interface ProvisionPlan {
  items: { kind: 'group' | 'project'; path: string; action: 'create' | 'finish' | 'reuse'; steps: string[] }[];
  blockers: string[];
  proposals: string[];
  hash: string;
}
export interface Workspace {
  id: string;
  name: string;
  created_at: string;
}
export interface Policy {
  limits: { max_implementation_passes: number; max_job_attempts: number };
  gates: Record<GateId, { title: string; skippable: boolean; skip_forbidden_reason?: string; fix_targets: string[] }>;
}
export interface OracleReadiness {
  database_engine: 'oracle';
  status: 'NOT_CONFIGURED' | 'READY' | 'BLOCKED';
  profile: { profile_id: string; oracle_version: string; service_name: string; environment: string; schema_ref: string; login_user?: string; url?: string } | null;
  reasons: string[];
  /** What the last test said when it passed. */
  detail?: string;
  /** When the Oracle check last ran, or null. */
  checked_at: string | null;
}
export interface SharedGitLab {
  base_url: string;
  parent_group: string;
}
export interface SharedOracle {
  oracle_version: string;
  service_name: string;
  environment: 'dev' | 'test' | 'staging';
  /** Where the database answers, as host:port/service. Never with a user name or password. */
  url?: string;
}
/** What every workspace shares. Tokens and passwords are never part of it. */
export interface Connections {
  gitlab: SharedGitLab | null;
  oracle: SharedOracle | null;
  suggested: { gitlab_url: string | null; oracle: SharedOracle | null };
  workspaces_with_database: number;
}
export interface GitLabCheck {
  ok: boolean;
  steps: { name: string; ok: boolean; detail: string }[];
}
export interface EngineEvent {
  id: number;
  type: string;
  occurred_at: string;
  iteration_id: string | null;
  actor: Actor;
  data: Record<string, unknown>;
}
export type GateDecision =
  | { action: 'APPROVE'; comment?: string; omit?: ('specification' | 'architecture')[]; service?: ServiceDecisionInput; tables?: string[] }
  | { action: 'FIX'; comment: string; target_phase: string; needs?: { builds: Builds; data: DataNeed } }
  | { action: 'SKIP'; rationale: string; risk: string; compensating_control: string };

export type ReleaseState = 'DRAFT' | 'AUTHORIZED' | 'WAITING_MERGES' | 'PREPARING_DOCS' | 'WAITING_PIPELINES' | 'READY_TO_TAG' | 'TAGGING' | 'TAGGED' | 'PUBLISHING' | 'PUBLISHED' | 'BLOCKED' | 'PARTIAL_TAG' | 'PARTIAL_PUBLISH' | 'CANCELED';
type RepositoryRole = 'frontend' | 'backend' | 'orchestration';
export interface ReleaseComponent {
  role: RepositoryRole;
  baseline: string;
  candidate: string;
  changed: boolean;
  commits: number;
}
export interface ReleasePreview {
  version: string;
  hash: string;
  iterations: { id: string; title: string }[];
  components: ReleaseComponent[];
  unapproved: { role: RepositoryRole; sha: string }[];
  required_jobs: Partial<Record<RepositoryRole, string[]>> | null;
  problems: string[];
}
export interface Release {
  id: string;
  workspace_id: string;
  version: string;
  state: ReleaseState;
  revision: number;
  status: string;
  iterations: { id: string; title: string }[];
  components: ReleaseComponent[];
  evidence: Partial<Record<RepositoryRole, { pipeline_id: number }>>;
  assets: { name: string; sha256: string }[];
  authorized_by: { id: string };
}
