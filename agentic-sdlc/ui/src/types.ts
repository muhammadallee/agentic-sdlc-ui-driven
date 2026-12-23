/** Shapes returned by the control API. The UI does not import engine code. */
export type IterationState =
  | 'DRAFT' | 'PROVISIONING' | 'READY' | 'RUNNING' | 'WAITING_CLARIFICATION' | 'WAITING_GATE'
  | 'FIX_REQUESTED' | 'REAPPROVAL_REQUIRED' | 'PAUSED' | 'BLOCKED' | 'MANUAL_FIX_REQUIRED'
  | 'VERIFYING' | 'MR_OPEN' | 'MERGING' | 'MERGED' | 'COMPLETED' | 'CANCELED';
export type PhaseName =
  | 'discovery' | 'requirements' | 'specify' | 'clarify_apply' | 'architecture_assess' | 'architecture_design'
  | 'planning' | 'implementation' | 'verification' | 'merge';
export type PhaseStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'BLOCKED' | 'SKIPPED' | 'STALE';
export type GateId = 'G0' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5';
export type Role = 'owner' | 'approver' | 'operator' | 'viewer' | 'engine' | 'worker';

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
export interface Iteration {
  /** The limits and review rule this iteration started with. */
  settings?: Preferences;
  id: string;
  workspace_id: string;
  title: string;
  flow: 'feature' | 'defect_fix' | 'brownfield';
  requirements: string;
  /** What is built. Absent until the requirements are written, unless a person chose it. */
  scope?: { builds: Builds; decided_by: 'requirements' | 'person'; reason: string };
  state: IterationState;
  previous_state: IterationState | null;
  revision: number;
  waiting_for: 'questions' | 'architecture_selection' | null;
  phases: Record<PhaseName, { status: PhaseStatus; generation: number; error: string | null }>;
  passes: { used: number; max: number };
  mode?: 'simulated' | 'live';
  findings?: string | null;
  gate: { id: GateId; opened_at: string; artifact_hashes: Record<string, string> } | null;
  gates: Partial<Record<GateId, { status: 'APPROVED' | 'SKIPPED' | 'NOT_APPLICABLE'; actor_id: string; timestamp: string; comment: string | null; rationale?: string }>>;
  impact?: Record<'specification' | 'architecture', { affected: boolean; rationale: string }> | null;
  inherited_architecture?: { iteration_id: string } | null;
  baseline?: { database: 'oracle' | 'none' | 'other' | 'unknown' } | null;
  questions: { items: Question[] } | null;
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
export interface GateViews {
  required: boolean;
  gate: string | null;
  documents: { path: string; viewed: boolean }[];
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
  profile: { profile_id: string; oracle_version: string; service_name: string; environment: string; schema_ref: string; url?: string } | null;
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
  | { action: 'APPROVE'; comment?: string; omit?: ('specification' | 'architecture')[] }
  | { action: 'FIX'; comment: string; target_phase: string }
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
