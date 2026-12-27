/**
 * Versioned contracts for AGENTIC-SDLC (plan sections 1.5, 1.6, 2.2, 3, 4.3, 5.2, 5.4, 7, 8, 10).
 *
 * Zod is the source of truth. `pnpm schemas:export` writes the JSON Schema files in
 * `agentic-sdlc/schemas/`. Cross-field rules written with `.refine` are enforced here
 * at runtime and are NOT expressible in the exported JSON Schema.
 */
import { z } from 'zod';
import { ServiceDecisionInput } from '../catalogue/fit.ts';
import { ORACLE_URL, ORACLE_URL_HELP } from './oracle-url.ts';
import { ITERATION_STATES, PHASE_STATES, RELEASE_STATES, ROLES, WORK_PACKAGE_STATES } from '../state/states.ts';

const version1 = z.literal(1);
const text = z.string().trim().min(1);
const sha = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/, 'expected a full git object id');
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, 'expected a sha256 hex digest');
const timestamp = z.iso.datetime();
const hashMap = z.record(z.string(), sha256);

/** Repo-relative, forward slashes, no drive letter, no `..`. Safe to commit and move between machines. */
const portablePath = text.regex(
  /^(?!\/)(?![A-Za-z]:)(?!.*\\)(?!(?:.*\/)?\.\.(?:\/|$)).+$/,
  'expected a portable repo-relative path',
);
/** A git remote with no password or token. HTTP(S) may carry no userinfo at all, since a bare token fits there. */
const remote = text
  .regex(/^(?!https?:\/\/[^/]*@).+$/i, 'an http(s) remote must not contain credentials')
  .regex(/^(?![a-z+]+:\/\/[^/@]*:[^/@]*@).+$/i, 'remote must not contain a password');

const iterationId = z.string().regex(/^I-\d{4,}$/);
const releaseId = z.string().regex(/^R-\d{4,}$/);
const workPackageId = z.string().regex(/^WP-([A-Z]+-)?\d{3,}$/);

export const Role = z.enum(ROLES);

// --- Iteration (2.2) ---------------------------------------------------------

const Repository = z.strictObject({
  project_id: text,
  remote,
  base_branch: text,
  branch: z.string().regex(/^feature-agentic\/[A-Za-z0-9][A-Za-z0-9._/-]*$/),
  base_commit: sha,
});

export const Iteration = z.strictObject({
  schema_version: version1,
  iteration_id: iterationId,
  flow: z.enum(['feature', 'defect_fix', 'brownfield']),
  workspace_id: text,
  gitlab: z.strictObject({ base_url: z.url(), group_id: text, parent_group: text }),
  repositories: z.strictObject({
    orchestration: Repository,
    frontend: Repository,
    backend: Repository.extend({
      db_source_path: portablePath,
      database_engine: z.literal('oracle'),
      database_profile_ref: text,
    }),
  }),
});

export const IterationStateDoc = z
  .strictObject({
    schema_version: version1,
    iteration_id: iterationId,
    revision: z.int().nonnegative(),
    state: z.enum(ITERATION_STATES),
    previous_state: z.enum(ITERATION_STATES).nullable(),
    phases: z.record(z.string(), z.enum(PHASE_STATES)),
    implementation_passes: z
      .strictObject({ used: z.int().nonnegative(), max: z.int().positive() })
      .refine((p) => p.used <= p.max, 'used passes exceed the maximum'),
    updated_at: timestamp,
  })
  .refine((d) => !['PAUSED', 'BLOCKED'].includes(d.state) || d.previous_state !== null, {
    message: 'PAUSED and BLOCKED must record the state to return to',
    path: ['previous_state'],
  });

// --- Gates (1.5) -------------------------------------------------------------

export const GateId = z.enum(['G0', 'G1', 'G2', 'G3', 'G4', 'G5']);

export const GatePacket = z
  .strictObject({
    schema_version: version1,
    gate_id: GateId,
    revision: z.int().nonnegative(),
    status: z.enum(['PENDING', 'APPROVED', 'FIX_REQUESTED', 'SKIPPED', 'REAPPROVAL_REQUIRED']),
    scope: z.array(iterationId).min(1),
    artifact_revisions: z.record(z.string(), text),
    artifact_hashes: hashMap,
    guideline_hashes: hashMap,
    repository_commits: z.record(z.string(), sha),
    verification_evidence_hashes: hashMap,
    clarify_answers: z.array(z.unknown()),
    converge_findings: z.array(z.unknown()),
    override_records: z.array(z.unknown()),
    changed_after_approval: z.array(z.unknown()),
    decision: z.strictObject({
      actor_id: text.nullable(),
      actor_role: Role.nullable(),
      timestamp: timestamp.nullable(),
      comment: z.string().nullable(),
    }),
  })
  .refine(
    (g) =>
      !['APPROVED', 'FIX_REQUESTED', 'SKIPPED'].includes(g.status) ||
      (g.decision.actor_id !== null && g.decision.actor_role !== null && g.decision.timestamp !== null),
    { message: 'a decided gate must name the human who decided it', path: ['decision'] },
  )
  .refine((g) => g.status !== 'FIX_REQUESTED' || Boolean(g.decision.comment?.trim()), {
    message: 'a fix request needs a comment',
    path: ['decision', 'comment'],
  })
  .refine((g) => !(g.gate_id === 'G5' && g.status === 'SKIPPED'), {
    message: 'G5 is non-skippable',
    path: ['status'],
  });

export const GateDecision = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('APPROVE'),
    comment: z.string().optional(),
    /** Fixes only, at G1: stages the approver confirms do not apply. */
    omit: z.array(z.enum(['specification', 'architecture'])).optional(),
    /** At G1, where the work belongs. Without it the architect's advice, which is shown there, is followed. */
    service: ServiceDecisionInput.optional(),
    /** Where tables that were there before are changed: each of them, by name. */
    tables: z.array(text).optional(),
  }),
  z.strictObject({
    action: z.literal('FIX'), comment: text, target_phase: text,
    /** With the requirements as the target: what the work needs, instead of what was read from them. */
    needs: z.strictObject({ builds: z.enum(['both', 'backend', 'frontend']), data: z.enum(['none', 'new', 'existing']) }).optional(),
  }),
  z.strictObject({ action: z.literal('SKIP'), rationale: text, risk: text, compensating_control: text }),
]);

// --- Artifacts (3.1, 3.2) ----------------------------------------------------

export const ArtifactManifestEntry = z.strictObject({
  schema_version: version1,
  artifact_id: text,
  kind: text,
  canonical_path: portablePath.startsWith('artifacts/'),
  owner: text,
  scope: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('product') }),
    z.strictObject({ type: z.literal('iteration'), iteration_id: iterationId }),
  ]),
  section_ids: z.array(text),
  content_hash: sha256,
  base_commit: sha,
  approved_revision: sha256.nullable(),
  dependencies: z.array(text),
  status: z.enum(['DRAFT', 'PROPOSED', 'APPROVED', 'STALE']),
  lock: z.strictObject({ holder: text, acquired_at: timestamp }).nullable(),
});

export const PatchProposal = z.strictObject({
  schema_version: version1,
  patch_id: z.uuid(),
  iteration_id: iterationId,
  artifact_id: text,
  section_id: text,
  operation: z.enum(['replace', 'append', 'insert', 'delete']),
  expected_base_commit: sha,
  expected_section_hash: sha256,
  rationale: text,
  affected_ids: z.array(text),
  content: z.string(),
});

// --- Work packages (4.3) -----------------------------------------------------

export const WorkPackage = z
  .strictObject({
    schema_version: version1,
    id: workPackageId,
    iteration: iterationId,
    agent_role: text,
    repository: z.enum(['orchestration', 'frontend', 'backend']),
    base_commit: sha,
    depends_on: z.array(workPackageId),
    allowed_paths: z.array(portablePath).min(1),
    verification: z.array(text).min(1),
    timeout_minutes: z.int().positive(),
    max_attempts: z.int().positive(),
    status: z.enum(WORK_PACKAGE_STATES),
  })
  .refine((wp) => !wp.depends_on.includes(wp.id), { message: 'a work package cannot depend on itself', path: ['depends_on'] });

// --- Workspace lease (3.2) ---------------------------------------------------

export const WorkspaceLease = z
  .strictObject({
    schema_version: version1,
    workspace_id: text,
    holder_host_id: z.uuid(),
    fencing_token: z.int().positive(),
    acquired_at: timestamp,
    expires_at: timestamp,
  })
  .refine((l) => Date.parse(l.expires_at) > Date.parse(l.acquired_at), {
    message: 'a lease must expire after it is acquired',
    path: ['expires_at'],
  });

// --- Release (7) -------------------------------------------------------------

export const ReleaseVersion = z.string().regex(/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){3}$/, 'expected major.minor.hotfix.build');

const ReleaseComponent = z.strictObject({
  baseline_sha: sha,
  candidate_sha: sha,
  changed: z.boolean(),
  required_pipeline_ids: z.array(text),
  tag: text.nullable(),
});

const NEEDS_GREEN_PIPELINES: readonly string[] = ['READY_TO_TAG', 'TAGGING', 'TAGGED', 'PUBLISHING', 'PUBLISHED'];

export const ReleaseManifest = z
  .strictObject({
    schema_version: version1,
    release_id: releaseId,
    version: ReleaseVersion,
    iterations: z.array(iterationId).min(1),
    components: z.strictObject({
      frontend: ReleaseComponent,
      backend: ReleaseComponent,
      orchestration: ReleaseComponent,
    }),
    integration_evidence: z.string().nullable(),
    all_required_pipelines_succeeded: z.boolean(),
    state: z.enum(RELEASE_STATES),
  })
  .superRefine((m, ctx) => {
    for (const [name, comp] of Object.entries(m.components)) {
      const path = ['components', name];
      if (!comp.changed && comp.tag !== null) {
        ctx.addIssue({ code: 'custom', path: [...path, 'tag'], message: 'an unchanged component must not be tagged' });
      }
      if (comp.changed && comp.tag !== `v${m.version}`) {
        ctx.addIssue({ code: 'custom', path: [...path, 'tag'], message: `a changed component must be tagged v${m.version}` });
      }
      if (NEEDS_GREEN_PIPELINES.includes(m.state) && comp.changed && comp.required_pipeline_ids.length === 0) {
        ctx.addIssue({ code: 'custom', path: [...path, 'required_pipeline_ids'], message: 'a changed component needs pipeline evidence' });
      }
    }
    if (!Object.values(m.components).some((comp) => comp.changed)) {
      ctx.addIssue({ code: 'custom', path: ['components'], message: 'a release needs at least one changed component' });
    }
    if (NEEDS_GREEN_PIPELINES.includes(m.state) && !m.all_required_pipelines_succeeded) {
      ctx.addIssue({ code: 'custom', path: ['state'], message: `${m.state} requires all required pipelines to have succeeded` });
    }
  });

// --- Architecture selection (5.2.3) ------------------------------------------

export const ArchitectureDecision = z
  .strictObject({
    schema_version: version1,
    input_requirements_revision: sha256,
    status: z.enum(['PROPOSED', 'APPROVED', 'INHERITED', 'SUPERSEDED']),
    backend: z.strictObject({
      recommended: text,
      rationale: text,
      alternatives: z.array(text),
      selected: text.nullable(),
      topology_recommended: text,
      topology_selected: text.nullable(),
      cqrs_recommended: z.boolean(),
      optional_patterns_selected: z.array(text),
      database: z.literal('oracle'),
    }),
    frontend: z.strictObject({
      recommended: text,
      rationale: text,
      alternatives: z.array(text),
      selected: text.nullable(),
      state_strategy: text,
    }),
    human_decision: z.strictObject({
      actor_id: text.nullable(),
      timestamp: timestamp.nullable(),
      rationale: z.string().nullable(),
    }),
  })
  .superRefine((d, ctx) => {
    if (d.status !== 'APPROVED') return;
    if (d.human_decision.actor_id === null || d.human_decision.timestamp === null) {
      ctx.addIssue({ code: 'custom', path: ['human_decision'], message: 'approval needs a human actor and time' });
    }
    const selections = [
      { path: ['backend', 'selected'], selected: d.backend.selected, recommended: d.backend.recommended },
      { path: ['backend', 'topology_selected'], selected: d.backend.topology_selected, recommended: d.backend.topology_recommended },
      { path: ['frontend', 'selected'], selected: d.frontend.selected, recommended: d.frontend.recommended },
    ];
    for (const s of selections) {
      if (s.selected === null) {
        ctx.addIssue({ code: 'custom', path: s.path, message: 'approval needs an explicit selection' });
      } else if (s.selected !== s.recommended && !d.human_decision.rationale?.trim()) {
        ctx.addIssue({ code: 'custom', path: ['human_decision', 'rationale'], message: 'a non-default selection needs a rationale' });
      }
    }
  });

// --- Events and mutations (10) -----------------------------------------------

export const EventEnvelope = z.strictObject({
  schema_version: version1,
  id: z.int().positive(),
  type: text,
  occurred_at: timestamp,
  workspace_id: text,
  iteration_id: iterationId.nullable(),
  actor: z.strictObject({ id: text, role: Role }),
  revision: z.int().nonnegative(),
  simulated: z.boolean(),
  data: z.record(z.string(), z.unknown()),
});

/** Common part of every mutation request. The actor is derived from the session, never from the body. */
export const MutationEnvelope = z.strictObject({
  idempotency_key: z.uuid(),
  expected_revision: z.int().nonnegative(),
});

// --- Handoff (8) -------------------------------------------------------------

export const Handoff = z.strictObject({
  schema_version: version1,
  workspace_id: text,
  iteration_ids: z.array(iterationId),
  release_id: releaseId.nullable(),
  created_at: timestamp,
  repositories: z.record(
    z.string(),
    z.strictObject({ project_id: text, remote, branch: text, commit: sha }),
  ),
  db_source_path: portablePath,
  hashes: z.strictObject({ policy: sha256, artifacts: sha256, guidelines: sha256 }),
  work_packages: z.strictObject({ completed: z.array(workPackageId), pending: z.array(workPackageId) }),
  remaining_passes: z.int().nonnegative(),
  toolchain_lock_hash: sha256,
  pending_remote_operations: z.array(z.strictObject({ idempotency_key: z.uuid(), kind: text })),
  blockers: z.array(text),
  next_action: text,
});

// --- Oracle profile reference (5.4) ------------------------------------------

export const OracleProfileRef = z.strictObject({
  schema_version: version1,
  profile_id: text,
  /** Host, port and service, never with a user name or password. */
  url: text.regex(ORACLE_URL, ORACLE_URL_HELP).optional(),
  oracle_version: text,
  service_name: text,
  environment: z.enum(['dev', 'test', 'staging']),
  schema_ref: text,
  /** The user that signs in, when it is not the schema itself: one that may only read. */
  login_user: text.optional(),
  credential_ref: text.regex(/^(os-keychain|vault):.+$/, 'credentials are referenced, never embedded'),
});

/** Everything exported as a JSON Schema file, keyed by file stem. */
export const exportedSchemas = {
  'iteration': Iteration,
  'iteration-state': IterationStateDoc,
  'gate-packet': GatePacket,
  'gate-decision': GateDecision,
  'artifact-manifest-entry': ArtifactManifestEntry,
  'patch-proposal': PatchProposal,
  'work-package': WorkPackage,
  'workspace-lease': WorkspaceLease,
  'release-manifest': ReleaseManifest,
  'architecture-decision': ArchitectureDecision,
  'event-envelope': EventEnvelope,
  'mutation-envelope': MutationEnvelope,
  'handoff': Handoff,
  'oracle-profile-ref': OracleProfileRef,
} as const;
