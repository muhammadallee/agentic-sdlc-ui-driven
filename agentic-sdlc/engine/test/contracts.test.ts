import { describe, expect, it } from 'vitest';
import * as c from '../src/contracts/index.ts';

const without = (obj: object, key: string) =>
  Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));

const sha = 'a'.repeat(40);
const hash = 'b'.repeat(64);
const when = '2026-12-17T05:00:00.000Z';
const uuid = '5f0c3f8e-6f1e-4a43-9a3b-2a6d3f0e1b21';

const repo = {
  project_id: '42',
  remote: 'git@gitlab.example.com:org/product/frontend.git',
  base_branch: 'main',
  branch: 'feature-agentic/I-0001',
  base_commit: sha,
};

const iteration = {
  schema_version: 1,
  iteration_id: 'I-0001',
  flow: 'feature',
  workspace_id: 'product-001',
  gitlab: { base_url: 'https://gitlab.example.com', group_id: '7', parent_group: 'org/product' },
  repositories: {
    orchestration: repo,
    frontend: repo,
    backend: { ...repo, db_source_path: 'src/main/resources/db', database_engine: 'oracle', database_profile_ref: 'oracle-dev' },
  },
};

describe('iteration', () => {
  it('accepts the shape from plan section 2.2', () => {
    expect(c.Iteration.safeParse(iteration).success).toBe(true);
  });
  it.each(['postgresql', 'h2', 'mysql', 'sqlite'])('rejects %s as the application database', (engine) => {
    const bad = structuredClone(iteration);
    bad.repositories.backend.database_engine = engine;
    expect(c.Iteration.safeParse(bad).success).toBe(false);
  });
  it.each(['C:\\work\\db', '/srv/db', '../db', 'src/../../db'])('rejects a non-portable db_source_path: %s', (p) => {
    const bad = structuredClone(iteration);
    bad.repositories.backend.db_source_path = p;
    expect(c.Iteration.safeParse(bad).success).toBe(false);
  });
  it('rejects a delivery branch outside feature-agentic/', () => {
    const bad = structuredClone(iteration);
    bad.repositories.frontend = { ...repo, branch: 'main' };
    expect(c.Iteration.safeParse(bad).success).toBe(false);
  });
  it.each([
    'https://oauth2:glpat-abc123@gitlab.example.com/org/x.git',
    'https://glpat-abc123@gitlab.example.com/org/x.git',
    'HTTP://token@gitlab.example.com/org/x.git',
    'ssh://git:secret@gitlab.example.com/org/x.git',
  ])('rejects a remote with embedded credentials: %s', (remote) => {
    const bad = structuredClone(iteration);
    bad.repositories.frontend = { ...repo, remote };
    expect(c.Iteration.safeParse(bad).success).toBe(false);
  });
  it.each(['https://gitlab.example.com/org/x.git', 'ssh://git@gitlab.example.com/org/x.git', 'git@gitlab.example.com:org/x.git'])('accepts the credential-free remote %s', (remote) => {
    const ok = structuredClone(iteration);
    ok.repositories.frontend = { ...repo, remote };
    expect(c.Iteration.safeParse(ok).success).toBe(true);
  });
});

describe('iteration state', () => {
  const state = {
    schema_version: 1, iteration_id: 'I-0001', revision: 3, state: 'RUNNING', previous_state: null,
    phases: { requirements: 'SUCCEEDED', spec: 'RUNNING' },
    implementation_passes: { used: 0, max: 3 }, updated_at: when,
  };
  it('accepts a running iteration', () => {
    expect(c.IterationStateDoc.safeParse(state).success).toBe(true);
  });
  it('requires previous_state while paused, so resume knows where to return', () => {
    expect(c.IterationStateDoc.safeParse({ ...state, state: 'PAUSED' }).success).toBe(false);
    expect(c.IterationStateDoc.safeParse({ ...state, state: 'PAUSED', previous_state: 'RUNNING' }).success).toBe(true);
  });
  it('requires previous_state while blocked', () => {
    expect(c.IterationStateDoc.safeParse({ ...state, state: 'BLOCKED' }).success).toBe(false);
  });
  it('rejects more used passes than the maximum', () => {
    expect(c.IterationStateDoc.safeParse({ ...state, implementation_passes: { used: 4, max: 3 } }).success).toBe(false);
  });
});

describe('gate packet', () => {
  const packet = {
    schema_version: 1, gate_id: 'G5', revision: 3, status: 'PENDING', scope: ['I-0001'],
    artifact_revisions: {}, artifact_hashes: {}, guideline_hashes: {}, repository_commits: {},
    verification_evidence_hashes: {}, clarify_answers: [], converge_findings: [],
    override_records: [], changed_after_approval: [],
    decision: { actor_id: null, actor_role: null, timestamp: null, comment: null },
  };
  const decided = { actor_id: 'ali', actor_role: 'approver', timestamp: when, comment: null };

  it('accepts a pending gate with an empty decision', () => {
    expect(c.GatePacket.safeParse(packet).success).toBe(true);
  });
  it('rejects APPROVED without an actor', () => {
    expect(c.GatePacket.safeParse({ ...packet, status: 'APPROVED' }).success).toBe(false);
  });
  it('accepts APPROVED with an actor and no comment', () => {
    expect(c.GatePacket.safeParse({ ...packet, status: 'APPROVED', decision: decided }).success).toBe(true);
  });
  it('rejects FIX_REQUESTED without a comment', () => {
    expect(c.GatePacket.safeParse({ ...packet, status: 'FIX_REQUESTED', decision: decided }).success).toBe(false);
  });
  it('rejects G5 as SKIPPED', () => {
    expect(c.GatePacket.safeParse({ ...packet, status: 'SKIPPED', decision: decided }).success).toBe(false);
  });
});

describe('gate decision request', () => {
  it('accepts approve without a comment', () => {
    expect(c.GateDecision.safeParse({ action: 'APPROVE' }).success).toBe(true);
  });
  it('requires a comment and a target phase for fix', () => {
    expect(c.GateDecision.safeParse({ action: 'FIX', comment: 'Tighten AC-3' }).success).toBe(false);
    expect(c.GateDecision.safeParse({ action: 'FIX', target_phase: 'spec' }).success).toBe(false);
    expect(c.GateDecision.safeParse({ action: 'FIX', comment: '   ', target_phase: 'spec' }).success).toBe(false);
    expect(c.GateDecision.safeParse({ action: 'FIX', comment: 'Tighten AC-3', target_phase: 'spec' }).success).toBe(true);
  });
  it.each(['rationale', 'risk', 'compensating_control'])('requires %s for skip', (field) => {
    const full = { action: 'SKIP', rationale: 'r', risk: 'k', compensating_control: 'c' };
    expect(c.GateDecision.safeParse(full).success).toBe(true);
    expect(c.GateDecision.safeParse(without(full, field)).success).toBe(false);
  });
});

describe('artifact manifest entry', () => {
  const entry = {
    schema_version: 1, artifact_id: 'SPEC-I-0001', kind: 'spec',
    canonical_path: 'artifacts/iterations/I-0001/spec.md', owner: 'spec-agent',
    scope: { type: 'iteration', iteration_id: 'I-0001' }, section_ids: ['US-001'],
    content_hash: hash, base_commit: sha, approved_revision: null, dependencies: [], status: 'DRAFT', lock: null,
  };
  it('accepts a canonical path under artifacts/', () => {
    expect(c.ArtifactManifestEntry.safeParse(entry).success).toBe(true);
  });
  it.each(['docs/spec.md', 'artifacts/../engine/x.ts', '/artifacts/spec.md', 'artifacts\\spec.md'])('rejects %s', (p) => {
    expect(c.ArtifactManifestEntry.safeParse({ ...entry, canonical_path: p }).success).toBe(false);
  });
});

describe('patch proposal', () => {
  const patch = {
    schema_version: 1, patch_id: uuid, iteration_id: 'I-0001', artifact_id: 'SPEC-I-0001', section_id: 'US-001',
    operation: 'replace', expected_base_commit: sha, expected_section_hash: hash,
    rationale: 'Clarified retention', affected_ids: ['REQ-001', 'AC-001'], content: 'New text',
  };
  it('accepts the shape from plan section 3.2', () => {
    expect(c.PatchProposal.safeParse(patch).success).toBe(true);
  });
  it('rejects a patch with no expected section hash, which would allow blind overwrites', () => {
    expect(c.PatchProposal.safeParse(without(patch, 'expected_section_hash')).success).toBe(false);
  });
});

describe('work package', () => {
  const wp = {
    schema_version: 1, id: 'WP-001', iteration: 'I-0001', agent_role: 'backend-developer', repository: 'backend',
    base_commit: sha, depends_on: ['WP-DB-001'], allowed_paths: ['src/main/java/customer/**'],
    verification: ['./mvnw test'], timeout_minutes: 30, max_attempts: 3, status: 'PENDING',
  };
  it('accepts the shape from plan section 4.3', () => {
    expect(c.WorkPackage.safeParse(wp).success).toBe(true);
  });
  it.each([['../**'], ['/etc/**'], ['C:/Windows/**'], []])('rejects allowed_paths %j', (...paths) => {
    expect(c.WorkPackage.safeParse({ ...wp, allowed_paths: paths }).success).toBe(false);
  });
  it('rejects unbounded attempts', () => {
    expect(c.WorkPackage.safeParse({ ...wp, max_attempts: 0 }).success).toBe(false);
  });
  it('rejects a package that depends on itself', () => {
    expect(c.WorkPackage.safeParse({ ...wp, depends_on: ['WP-001'] }).success).toBe(false);
  });
});

describe('workspace lease', () => {
  const lease = {
    schema_version: 1, workspace_id: 'product-001', holder_host_id: uuid, fencing_token: 4,
    acquired_at: when, expires_at: '2026-12-17T05:10:00.000Z',
  };
  it('accepts a lease with a fencing token', () => {
    expect(c.WorkspaceLease.safeParse(lease).success).toBe(true);
  });
  it('rejects a lease that expires before it starts', () => {
    expect(c.WorkspaceLease.safeParse({ ...lease, expires_at: '2026-12-17T04:00:00.000Z' }).success).toBe(false);
  });
});

describe('release manifest', () => {
  const changed = { baseline_sha: sha, candidate_sha: 'c'.repeat(40), changed: true, required_pipeline_ids: ['901'], tag: 'v1.0.0.0' };
  const unchanged = { baseline_sha: sha, candidate_sha: sha, changed: false, required_pipeline_ids: [], tag: null };
  const manifest = {
    schema_version: 1, release_id: 'R-0001', version: '1.0.0.0', iterations: ['I-0001'],
    components: { frontend: changed, backend: unchanged, orchestration: changed },
    integration_evidence: 'evidence/R-0001.json', all_required_pipelines_succeeded: true, state: 'READY_TO_TAG',
  };
  const withComponents = (patch: object) => ({ ...manifest, components: { ...manifest.components, ...patch } });

  it('accepts changed components tagged and unchanged ones untagged', () => {
    expect(c.ReleaseManifest.safeParse(manifest).success).toBe(true);
  });
  it('rejects a tag on an unchanged component', () => {
    expect(c.ReleaseManifest.safeParse(withComponents({ backend: { ...unchanged, tag: 'v1.0.0.0' } })).success).toBe(false);
  });
  it('rejects a changed component with no tag planned', () => {
    expect(c.ReleaseManifest.safeParse(withComponents({ frontend: { ...changed, tag: null } })).success).toBe(false);
  });
  it('rejects a tag that does not match the release version', () => {
    expect(c.ReleaseManifest.safeParse(withComponents({ frontend: { ...changed, tag: 'v9.9.9.9' } })).success).toBe(false);
  });
  it('rejects a changed component with no required pipeline evidence once ready to tag', () => {
    expect(c.ReleaseManifest.safeParse(withComponents({ frontend: { ...changed, required_pipeline_ids: [] } })).success).toBe(false);
  });
  it('accepts a draft whose pipelines do not exist yet', () => {
    const draft = { ...withComponents({ frontend: { ...changed, required_pipeline_ids: [] } }), state: 'DRAFT', all_required_pipelines_succeeded: false };
    expect(c.ReleaseManifest.safeParse(draft).success).toBe(true);
  });
  it('rejects a release in which nothing changed (AC-34)', () => {
    expect(c.ReleaseManifest.safeParse(withComponents({ frontend: unchanged, orchestration: unchanged })).success).toBe(false);
  });
  it.each(['1.0.0', '1.0.0.0.0', 'v1.0.0.0', '1.0.-1.0', '1.0.a.0'])('rejects version %s', (version) => {
    expect(c.ReleaseVersion.safeParse(version).success).toBe(false);
  });
  it.each(['READY_TO_TAG', 'TAGGING', 'TAGGED', 'PUBLISHING', 'PUBLISHED'])('rejects state %s while pipelines have not all succeeded', (state) => {
    expect(c.ReleaseManifest.safeParse({ ...manifest, state, all_required_pipelines_succeeded: false }).success).toBe(false);
  });
});

describe('architecture decision', () => {
  const decision = {
    schema_version: 1, input_requirements_revision: hash, status: 'PROPOSED',
    backend: {
      recommended: 'feature_based', rationale: 'Independent business features', alternatives: ['layered'], selected: null,
      topology_recommended: 'modular_monolith', topology_selected: null, cqrs_recommended: false,
      optional_patterns_selected: [], database: 'oracle',
    },
    frontend: {
      recommended: 'feature_based_spa', rationale: 'List/detail routes', alternatives: ['component_page'], selected: null,
      state_strategy: 'local state plus server state',
    },
    human_decision: { actor_id: null, timestamp: null, rationale: null },
  };
  const approved = {
    ...decision, status: 'APPROVED',
    backend: { ...decision.backend, selected: 'feature_based', topology_selected: 'modular_monolith' },
    frontend: { ...decision.frontend, selected: 'feature_based_spa' },
    human_decision: { actor_id: 'ali', timestamp: when, rationale: null },
  };

  it('accepts a proposal that nobody has decided yet', () => {
    expect(c.ArchitectureDecision.safeParse(decision).success).toBe(true);
  });
  it('rejects a non-Oracle database', () => {
    expect(c.ArchitectureDecision.safeParse({ ...decision, backend: { ...decision.backend, database: 'postgresql' } }).success).toBe(false);
  });
  it('accepts approval of the recommended defaults without a rationale', () => {
    expect(c.ArchitectureDecision.safeParse(approved).success).toBe(true);
  });
  it('rejects approval with no human actor', () => {
    expect(c.ArchitectureDecision.safeParse({ ...approved, human_decision: decision.human_decision }).success).toBe(false);
  });
  it('rejects approval while a selection is still empty', () => {
    expect(c.ArchitectureDecision.safeParse({ ...approved, frontend: decision.frontend }).success).toBe(false);
  });
  it('requires a rationale when the human picks a non-default backend', () => {
    const nonDefault = { ...approved, backend: { ...approved.backend, selected: 'hexagonal' } };
    expect(c.ArchitectureDecision.safeParse(nonDefault).success).toBe(false);
    expect(c.ArchitectureDecision.safeParse({ ...nonDefault, human_decision: { ...approved.human_decision, rationale: 'Three payment adapters' } }).success).toBe(true);
  });
  it('requires a rationale when the human picks a non-default topology', () => {
    const nonDefault = { ...approved, backend: { ...approved.backend, topology_selected: 'microservices' } };
    expect(c.ArchitectureDecision.safeParse(nonDefault).success).toBe(false);
  });
});

describe('event envelope', () => {
  const event = {
    schema_version: 1, id: 12, type: 'iteration.state_changed', occurred_at: when,
    workspace_id: 'product-001', iteration_id: 'I-0001', actor: { id: 'ali', role: 'operator' },
    revision: 4, simulated: true, data: {},
  };
  it('accepts an event with a positive integer id', () => {
    expect(c.EventEnvelope.safeParse(event).success).toBe(true);
  });
  it('rejects id 0, because SSE cursors start after 0', () => {
    expect(c.EventEnvelope.safeParse({ ...event, id: 0 }).success).toBe(false);
  });
  it('requires events to say whether they are simulated', () => {
    expect(c.EventEnvelope.safeParse(without(event, 'simulated')).success).toBe(false);
  });
});

describe('mutation envelope', () => {
  const body = { idempotency_key: uuid, expected_revision: 3 };
  it('accepts an idempotency key and an expected revision', () => {
    expect(c.MutationEnvelope.safeParse(body).success).toBe(true);
  });
  it.each(['idempotency_key', 'expected_revision'])('rejects a mutation without %s', (field) => {
    expect(c.MutationEnvelope.safeParse(without(body, field)).success).toBe(false);
  });
  it('rejects a client-supplied actor, because identity comes from the session', () => {
    expect(c.MutationEnvelope.safeParse({ ...body, actor: { id: 'someone', role: 'owner' } }).success).toBe(false);
  });
});

describe('handoff', () => {
  const handoff = {
    schema_version: 1, workspace_id: 'product-001', iteration_ids: ['I-0001'], release_id: null,
    created_at: when,
    repositories: { backend: { project_id: '42', remote: 'git@gitlab.example.com:o/p/backend.git', branch: 'feature-agentic/I-0001', commit: sha } },
    db_source_path: 'src/main/resources/db',
    hashes: { policy: hash, artifacts: hash, guidelines: hash },
    work_packages: { completed: [], pending: ['WP-001'] },
    remaining_passes: 2, toolchain_lock_hash: hash, pending_remote_operations: [], blockers: [], next_action: 'start',
  };
  it('accepts a portable handoff', () => {
    expect(c.Handoff.safeParse(handoff).success).toBe(true);
  });
  it('rejects unknown fields, so a token or local path cannot ride along', () => {
    expect(c.Handoff.safeParse({ ...handoff, gitlab_token: 'glpat-abc' }).success).toBe(false);
    expect(c.Handoff.safeParse({ ...handoff, local_path: 'C:/Users/me/work' }).success).toBe(false);
  });
});

describe('Oracle profile reference', () => {
  const ref = {
    schema_version: 1, profile_id: 'oracle-dev', oracle_version: '23ai Free', service_name: 'FREEPDB1',
    environment: 'test', schema_ref: 'app_test', credential_ref: 'os-keychain:agentic-sdlc/oracle-dev',
  };
  it('accepts a profile that points at credentials without containing them', () => {
    expect(c.OracleProfileRef.safeParse(ref).success).toBe(true);
  });
  it.each(['password', 'username', 'connection_string'])('has no room for %s', (field) => {
    expect(c.OracleProfileRef.safeParse({ ...ref, [field]: 'x' }).success).toBe(false);
  });
});
