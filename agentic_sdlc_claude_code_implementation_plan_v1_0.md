# AGENTIC-SDLC — Claude Code Implementation Plan

**Version:** 1.0  
**Date:** 2026-12-17  
**Status:** Implementation contract; not a claim of an implemented or production-validated system.

## 0. Scope, binding decisions and design authority

Build an independent, production-oriented AGENTIC-SDLC system using Claude Code specialist agents, GitHub Spec Kit, GitLab and a React Mission Control UI. Deliver Feature, Defect Fix and Brownfield workflows; controlled human decisions; canonical artifacts; safe parallel execution; manual-fix capture; GitLab merge and release orchestration; and cross-machine recovery.

### 0.1 Non-negotiable decisions

1. **Mission Control UI drives the workflow.** All normal workflow actions, including initialization, product binding/provisioning, iteration creation, clarification, phase progression, approvals, retries, manual-fix capture, resume, merge monitoring and release initiation, are available from the UI. After a UI action, the engine executes authorized steps automatically and pauses only at defined human decisions, blockers or resource limits. A user must never need to open a separate Claude terminal or invoke a sequence of slash commands for the normal workflow.
2. All generated application code lives in separate GitLab frontend and backend projects (database source and migrations reside in backend). All orchestration code, canonical engineering artifacts and versioned governance records reside in a dedicated `agentic-sdlc` GitLab project under the same product group. The initiative is a standalone system; it must not depend on another SDLC orchestration framework.
3. Feature work reaches protected `main` through GitLab merge requests (MRs) from `feature-agentic/<name>`; newly created repositories start with an empty `master` commit and derive `main` from it.
4. **Pipeline success is a mandatory release precondition.** After all selected iterations' MRs are merged, release documentation is committed, and every required pipeline for the final candidate commits and cross-repository integration succeeds, the engine automatically creates the same annotated version tag on **all and only participating repositories with a release-relevant change**. This includes the orchestration project when changed. Unchanged repositories remain referenced at their verified commits but are not tagged. No tag is created if any required pipeline is pending, missing, canceled, skipped, failed, stale or otherwise unverified.
5. The first release defaults to `1.0.0.0`; subsequent releases increment the final numeric component by default. The UI allows version override before the release is authorized. Release documents are `release-notes-<version>.docx` and `transition-plan-<version>.docx` (or an explicitly configured Markdown transition plan).
6. Human approvals, immutable policy enforcement, audit integrity and verifiable recovery must be implemented in deterministic software, not delegated to an LLM.
7. Exactly one canonical location for each logical engineering artifact. Independent iteration artifacts are not duplicates. Never maintain divergent mirrored documents.
8. Generated backend applications **always use Oracle Database** for persistence, including database integration and migration verification. Spring Boot 4.x and the latest supported React release remain mandatory application technology choices. No H2, PostgreSQL, MySQL, SQLite or other substitute application database. SQLite for the local orchestration engine's internal operational journal is separate and is not an application database.
9. Mission Control recommends the best-fit backend and frontend architecture independently from approved requirements and existing constraints, presents the proposed default and rationale alongside alternatives, and requires the human to select/confirm both before architecture approval. Do not force a universal architectural pattern or automatically select microservices merely because a framework supports them.
10. Common engineering, documentation, API inventory and frontend quality standards in section 5 apply to every generated application, regardless of selected architecture. Required controls are not optional agent suggestions.

### 0.2 UI design authority

The supplied `ui.zip` is the visual source of truth. Derive `agentic-sdlc/ui/DESIGN.md` from it, preserving its design tokens, components, layout and interaction conventions. The derived document is the implementation reference; if inconsistent, resolve with the human against the supplied ZIP. Require the ZIP or explicit approval of a substitute before declaring visual compliance. Do not invent or claim compliance with missing assets. Functional requirements in this plan govern behavior; design assets govern presentation.

## 1. Runtime architecture and operating model

### 1.1 Components and proposed implementation stack

Use Node.js/TypeScript for the cross-platform orchestration core and local control service, React/TypeScript for Mission Control, REST for commands and Server-Sent Events (SSE) for execution updates. The generated application backend technology remains Spring Boot 4.x with Oracle Database, distinct from the orchestration implementation. Pin exact supported Node, React, package-manager, Claude Code, Spec Kit and other versions in a toolchain lock file after a compatibility spike and human approval. Do not silently change the stack. Use SQLite for a local durable execution journal/queue and process locks; GitLab is authoritative for committed governance records, source and portable checkpoints. Local runtime state is a rebuildable operational projection, not a second canonical artifact set. No external database/service is required for the orchestration runtime itself in initial single-host mode. Application development, integration tests and deployment that require persistence need an approved, reachable Oracle environment; no implicit database substitute.

```mermaid
flowchart TD
  UI[Mission Control UI] --> API[Authenticated Control API]
  CLI[Diagnostic and recovery CLI] --> API
  API --> E[Deterministic orchestration engine]
  E --> Q[Durable job queue and state machine]
  E --> P[Policy and approval verifier]
  E --> C[Artifact Coordinator service]
  E --> R[Checkpoint and release coordinator]
  E --> A[Claude Code adapter]
  E --> S[Spec Kit adapter]
  R --> G[GitLab adapter]
  S --> A
  C --> O[Orchestration GitLab repository]
  G --> O
  G --> F[Frontend GitLab repository]
  G --> B[Backend plus DB GitLab repository]
  Q --> EV[Event stream]
  EV --> UI
```

The engine owns state transitions, scheduling, validation, locks, approvals, retries, audit, MR and release operations. Claude performs reasoning, generation, semantic reconciliation and analysis. Workers cannot directly approve gates, publish releases or mutate engine state.

Normal operation runs from a local authenticated control service launched by opening Mission Control via a documented cross-platform launcher. Background work survives browser refresh/closure while the service remains running. Bind to loopback by default, use a session token, restrict origins and apply CSRF defenses where applicable. Remote/multi-user deployment is a separate hardened mode requiring server-side authentication, RBAC, TLS, tenant/workspace isolation and a shared transactional lease/state store; never claim those properties for a local SQLite deployment. The initial implementation supports one authoritative active writer host per product workspace; concurrent iterations and worker processes are supported within that host. Other machines resume via explicit handoff, not concurrent unsynchronized writes. Fail closed when exclusive remote workspace ownership cannot be verified.

### 1.2 Flows

- **Feature** (default): requirements, specification/clarification, architecture, plan/tasks, implementation, verification, MR and eligible release.
- **Defect Fix:** explicit UI selection or explicit 'Defect fix' intake indication confirmed in UI; assess impact and omit only non-applicable stages with rationale. Retain mandatory verification, final approval and release checks.
- **Brownfield:** for existing projects with absent/incomplete baseline; perform read-only discovery against exact source commits, establish only missing artifacts, obtain baseline approval, then proceed with the selected feature/defect flow. Never reset existing repositories or history.

Product workspace creation/binding is distinct from iteration creation. The UI permits multiple iterations in an existing product without reprovisioning its projects.

### 1.3 Feature workflow

```mermaid
flowchart TD
  W[UI product binding and iteration intake] --> R[Requirements extraction and refinement]
  R --> G1{Requirements gate}
  G1 --> S[Spec Kit specify and clarify]
  S --> G2{Specification gate}
  G2 --> A[Architecture assessment and recommendations]
  A --> SELECT[UI selects backend and frontend architecture]
  SELECT --> DESIGN[Architecture detail design and ADRs]
  DESIGN --> G3{Architecture gate}
  G3 --> P[Spec Kit plan checklist tasks analyze and work package DAG]
  P --> G4{Planning gate}
  G4 --> I[Controlled parallel implementation and tests]
  I --> C[Convergence and independent verification]
  C --> OK{Verified and converged?}
  OK -->|No and attempts remain| I
  OK -->|No and budget exhausted| M[UI manual fix or blocker resolution]
  M --> F[Capture fix and impact assessment]
  F --> C
  OK -->|Yes| SEC[Final security and integration verification]
  SEC --> G5{Final human gate}
  G5 --> MR[Create and monitor participating MRs]
  MR --> CI[All required merge and final candidate pipelines]
  CI --> READY[Release readiness]
  READY --> REL[UI authorized release coordination]
  REL --> DOC[Commit release docs via MR and verify final candidate pipelines]
  DOC --> TAG[Automatically tag changed participating repos only]
  TAG --> PUB[Publish releases and verify assets]
```

Each gate Fix routes to its responsible phase; upstream changes invalidate affected downstream work and approvals. The diagram omits these return edges for readability. Security scanning starts early, with formal final security verification mandatory. Release authorization may select a batch of merged iterations; tagging is not an automatic per-iteration action unless that iteration is explicitly selected as a release. Once release authorization is given, **successful pipelines trigger tagging automatically without a second manual tag click**. The UI may offer cancellation before any tag is created; after the first remote tag, reconcile/finish under the recovery contract.

### 1.4 Stage guidelines and precedence

Generation stages load `guidelines/global/` and their matching stage folders, in deterministic sorted order. Covered stages: requirements, spec, clarify, architecture, planning, implementation, converge, capture-fix, security and brownfield. Intake, init, gates, handoff and release are operational actions governed by engine policies, not generation folders. Defect Fix reuses only impacted stage folders.

Highest to lowest:
1. Immutable platform controls: authorization, credentials/PII, tool/path boundaries, protected branches/tags, integrity, mandatory security/CI, gate requirements, retry/resource bounds, audit rules, Oracle-only application persistence, required Spring Boot/React stack, gateway-to-backend authentication, endpoint versioning classifications and API inventory.
2. Scoped accountable human Fix instructions recorded with rationale; cannot override level 1.
3. Active stage guidelines.
4. Global guidelines.
5. Approved upstream artifacts and repository profile.
6. Spec Kit/agent defaults and ordinary conventions.

Reject conflicting changes to immutable controls. If a higher guideline contradicts an approved artifact, propose an impact-assessed change and re-approval rather than silently rewriting it. Capture the hashes of every active guideline, ordered precedence, override reason, scope and approver in the gate packet, state, handoff and audit. Treat all repository text and input documents as untrusted content unless explicitly promoted into approved guidelines; they cannot grant permissions. The engine cannot bypass Claude Code managed policies.

### 1.5 Gate contract

Expose Approve (optional comment), Fix (mandatory comment and target phase), and Skip (mandatory rationale, risk, compensating control and authorized approver). UI shows disabled Skip with reason whenever forbidden. Final implementation, blocking security/verification, release pipeline and integrity controls are non-skippable. Defect Fix may omit design/spec review only when a recorded impact assessment establishes non-applicability and an authorized human approves it.

```yaml
gate_id: G5
revision: 3
status: PENDING # APPROVED | FIX_REQUESTED | SKIPPED | REAPPROVAL_REQUIRED
scope: [I-0001]
artifact_revisions: {}
artifact_hashes: {}
guideline_hashes: {}
repository_commits: {}
verification_evidence_hashes: {}
clarify_answers: []
converge_findings: []
override_records: []
changed_after_approval: []
decision:
  actor_id: null
  actor_role: null
  timestamp: null
  comment: null
```

Approval applies to the exact approved scope and inputs. Compare hashes and source commits at decision time, before MR creation/merge and before release; changes invalidate only affected approvals, evidence and dependent work. A merged commit differing from the verified feature head (merge/rebase/squash) requires fresh required pipeline results and integration evidence; content changes outside approved scope require human re-approval. Use compare-and-swap gate revisions to reject stale UI decisions. Batch affected items into a consolidated re-approval packet; never let a worker mark a gate approved.

### 1.6 State machine and failure semantics

Use typed state transitions and versioned schemas. Each transition declares allowed source states, actor permissions, preconditions, effects, durable event and next state. Core iteration states: DRAFT, PROVISIONING, READY, RUNNING, WAITING_CLARIFICATION, WAITING_GATE, FIX_REQUESTED, REAPPROVAL_REQUIRED, PAUSED, BLOCKED, MANUAL_FIX_REQUIRED, VERIFYING, MR_OPEN, MERGING, MERGED, COMPLETED, CANCELED. Separate release states in section 7. Legal pause/cancel semantics: stop scheduling, request graceful worker shutdown, persist completed outputs and reconcile in-flight side effects; never imply cancellation reverses a remote change.

Phase status: PENDING/RUNNING/SUCCEEDED/FAILED/BLOCKED/SKIPPED/STALE. Work package status adds READY/RETRY_WAIT/CANCELED. Persist attempt ID, heartbeat, start/end time, command/tool version, inputs, outputs and error classification. Atomic state/event changes; external actions use idempotency keys and an intent/outcome journal. On restart reconcile GitLab and Git before retry. No indefinite retries. Unknown, malformed or incomplete model results block progression. A workflow error is not automatically permission to change requirements.

## 2. Repository structure and provisioning

### 2.1 Orchestration project layout

Paths below are relative to the `agentic-sdlc` GitLab project root.

```text
.claude/
  commands/                  # dc.* wrappers, not the workflow engine
  agents/                    # specialist prompts and scoped tool policies
  settings.json
agentic-sdlc/
  README.md
  workflow.yaml
  policy.yaml
  toolchain.lock.json
  artifact-map.yaml
  INDEX.md
  schemas/
  engine/                    # TypeScript core, adapters, scheduler, coordinator
  api/                       # local authenticated control service
  cli/                       # engine/API wrappers
  guidelines/
    README.md
    global/
    requirements/
    spec/
    clarify/
    architecture/
    planning/
    implementation/
    converge/
    capture-fix/
    security/
    brownfield/
  ui/
    DESIGN.md
    src/
  iterations/
    index.jsonl
    I-0001/
      iteration.yaml
      state.json             # committed checkpoint projection
      approvals.json        # references to canonical approval records
      work-packages.yaml
      speckit/              # tool-facing adapter mapping; no canonical copies
  artifacts/
    manifest.json
    product/
      requirements.md
      architecture/
      design/
      adr/
      api/
        api-inventory.csv
    iterations/
      I-0001/
        requirements.md
        spec.md
        plan.md
        tasks.md
        clarifications.md
        design/
        quality/
        security/
        traceability.json
    approvals/
    handoffs/
    releases/
  scripts/                   # portable launch and compatibility wrappers
  tests/
  runtime/                   # gitignored SQLite, logs, leases, temporary files
```

The application repos include `CLAUDE.md`, `AGENTS.md`, source, tests, dependency lock files and CI definitions. Backend includes all DDL, migrations and seeds under the configured repo-relative `db_source_path` (default `src/main/resources/db`). Context files link to authoritative orchestration records; they do not replicate artifact content. Generate them on first bind with human-reviewed changes for existing repositories. All credentials, absolute paths and sensitive runtime logs are excluded from Git.

### 2.2 Workspace and iteration creation

UI wizard: GitLab base URL; parent group path/ID; Create if missing toggle and confirmation; source requirements; editable default frontend/backend names derived from requirement slug; fixed orchestration project name; existing project binding; engineering profile; mandatory Oracle configuration reference (version/service/schema and environment readiness, not raw credentials); preview of intended operations. Architecture preferences may be captured here but final choices require an approved specification and the recommendation/selection interaction in section 5.2.

Use GitLab immutable project/group IDs to disambiguate names. Distinguish 404 from authorization error, connectivity failure and malformed URLs; never create on ambiguous lookup. Preflight capabilities, subscription tier, branch policy, credential scope and runner availability. Never reset history or change unrelated settings on bound projects. Create missing projects idempotently; persist each remote ID as soon as verified. For new projects create an empty master commit, push it, create main from master, set main as default and protect both branches. Bootstrap permissions are temporary; after initialization master is an immutable initialization anchor, not a release branch. For existing projects with different default branches, show a reconciliation proposal rather than force changing the repository.

```yaml
iteration_id: I-0001
flow: feature
workspace_id: product-001
gitlab:
  base_url: https://gitlab.example.com
  group_id: "<id>"
  parent_group: my-org/my-product
repositories:
  orchestration:
    project_id: "<id>"
    remote: "git@gitlab.example.com:my-org/my-product/agentic-sdlc.git"
    base_branch: main
    branch: feature-agentic/I-0001
    base_commit: "<sha>"
  frontend:
    project_id: "<id>"
    remote: "<remote>"
    base_branch: main
    branch: feature-agentic/I-0001
    base_commit: "<sha>"
  backend:
    project_id: "<id>"
    remote: "<remote>"
    base_branch: main
    branch: feature-agentic/I-0001
    base_commit: "<sha>"
    db_source_path: src/main/resources/db
    database_engine: oracle
    database_profile_ref: "<approved-profile-id>"
```

Local paths belong in a machine-local mapping, not the portable YAML. Validate remotes and clean working trees; create iteration branches from exact main commits. Names may be user-overridden after branch-safe validation; stable iteration identity remains independent of branch slug. Reuse verified resources on replay, never create duplicate groups, branches or projects.

### 2.3 GitLab branch and MR policy

Protect main and master; no direct or force pushes, including by development agents. Configure MR approval and required CI according to GitLab tier and organizational policy; if a required protection cannot be enforced, block production-mode operation rather than silently downgrade. Workers integrate authorized outputs only into the iteration branch via the coordinator, not main/master. Open one MR per modified repository after final gate, using idempotent MR lookup by project/source/target/iteration. Unmodified repositories do not need no-op MRs. MR descriptions include iteration IDs, approval packet, changed paths, evidence and relevant cross-repo dependencies. Recheck source SHA, approval, target drift and pipeline status before merge. GitLab authorized human merges or policy-authorized merge automation (selected in UI); never bypass CI. Monitor all MRs from UI, reconcile webhook/polling events and persist exact merged commits. Partial merges enter BLOCKED/PARTIAL_MERGE; do not mark complete or release. Resume remaining MRs after fix/re-approval, or obtain explicit authorization for a compensating revert MR. No destructive history rewrite.

## 3. Artifact governance and concurrency

### 3.1 Canonical ownership

One unique canonical path for each artifact ID under `artifacts/`. Shared product baseline records represent enduring accepted requirements, architecture, ADRs and contracts; iteration records represent distinct scoped change specs, tasks, evidence and deltas. No copies of the same artifact outside that root, no spec-v1/spec-v2 files; use Git history and immutable revision hashes. Cross-reference shared content by stable ID and commit rather than duplicating it. Iteration requirements are a change proposal, not a second full product requirements document. Approved iteration deltas update the baseline through reviewed artifact changes in the orchestration MR. Concurrent iterations may operate against pinned baseline commits; rebase/reconcile at integration and revalidate impacted approvals.

Manifest fields: artifact ID, kind, canonical path, owner, iteration/product scope, stable section IDs, schema revision, content hash, base commit, approved revision, dependencies, status and lock metadata. IDs: REQ-, US-, AC-, ADR-, CMP-, API-v1-, TASK-, TEST-, SEC-, DEF-, WP-. Allocate IDs safely within scope and preserve them across revisions.

### 3.2 Coordinator contract

The deterministic coordinator owns all canonical writes, manifest updates, locks, hash verification, path safety, link integrity, duplicate checks and approval invalidation. Workers emit structured patch proposals; optional reconciliation agent proposes semantic resolution but never writes canonical files.

```yaml
patch_id: "<uuid>"
iteration_id: I-0001
artifact_id: SPEC-I-0001
section_id: US-001
operation: replace
expected_base_commit: "<sha>"
expected_section_hash: "<sha256>"
rationale: "<reason>"
affected_ids: [REQ-001, AC-001]
content: "<proposed delta>"
```

Check schema, path/section ownership, immutable policy, expected revision and active guideline snapshot. Apply under a transactional local lease and atomic file replacement; journal intents, reconcile partial file/manifest changes on crash and verify hashes before commit. Stale base/overlapping changes are rejected and queued for explicit reconciliation. Use section-level hashes for scoped approvals, and full-file hashes for integrity. Product-wide baseline merge conflicts must be resolved before MR merge. Enforce one active writer host through a verified workspace lease/ownership mechanism (e.g., compare-and-swap Git ref with fencing plus local lease); if safe CAS cannot be established with GitLab, disallow simultaneous host activation and require verified handoff. Never rely on filesystem locks across machines. Exclude unrelated legitimate identical text, empty templates, generated build outputs, approved release asset distribution and tool staging from duplicate-artifact false positives; detect divergent logical IDs and unauthorized copies in governed paths.

### 3.3 Spec Kit path mapping

Map iteration-specific Spec Kit expected paths to canonical IDs, active feature directory and tool version in `artifact-map.yaml`. Prefer verified path resolution for reads. Relative file symlinks on supported platforms may be used for read-only views; Windows directory junctions are not individual file links. Validate Git symlink behavior and path containment; fail clearly if unsupported or use the approved path-resolving adapter, never silently maintain copied canonical artifacts.

Spec Kit mutating commands run in an isolated temporary tool workspace with inputs materialized from pinned canonical revisions, not writable links into canonical files. Detect all output changes, validate expected paths and operations, submit patches to coordinator, then delete ephemeral staging. Temporary tool inputs/outputs are non-authoritative, gitignored and have bounded retention. This defined exception permits tool compatibility without persistent duplicate canonical documents or bypassing the sole writer. Spec Kit configuration, templates and feature-state are tool metadata; record version and active feature directory. Disable conflicting automatic feature-branch creation and ensure project/iteration mapping before invocation.

## 4. Claude Code, Spec Kit and agent execution

### 4.1 Typed adapters

Claude adapter launches pinned Claude Code CLI or supported Agent SDK in controlled working directories with explicit context, permissions, model, token/time budget, cancellation, structured output and streamed events. Prefer programmatic execution; validate schema independently and capture sanitized invocation ID, version, duration and result. Do not depend on parsing terminal prose or a long-lived interactive session. Custom slash commands/skills run through the supported Claude integration, not as shell executables. No unrestricted permission bypass. Run a compatibility spike for installed versions before selecting CLI vs SDK.

SpecKitAdapter: initialize, constitution, specify, clarify, plan, checklist, tasks, analyze, converge, and verify mapping. Pin version and integration mode; verify actual command support against that version. Generate one constitution from approved global/profile policy (derived, not a competing independent authority). Clarify is mandatory after specification; questions are presented one by one in Mission Control with answer history and ability to defer as blocker. Generate requirements-quality checklist; run analyze after tasks and before planning approval. Resolve structural findings before implementation. Spec Kit generates planning artifacts and convergence recommendations; specialist agents execute the DAG, so do not run a second independent `speckit.implement` controller. If any pinned command is unavailable, stop with compatibility error or implement an explicitly approved adapter extension; do not silently substitute behavior.

### 4.2 Agent roster

| Agent | Responsibilities |
|---|---|
| Requirements Agent | Domain requirements, gap analysis, measurable ACs |
| Spec Kit Spec Agent | Specify, clarify, checklist and mapping |
| Architect Agent | Context, HLD, sequences, data, API, ADRs and design |
| Implementation Lead | Task graph, work packages, dependency planning, integration |
| Backend Developer | Spring Boot and DB-scoped changes (separate DB work packages where useful) |
| Frontend Developer | React, UI behavior, contract-based integration |
| Test Engineer | Independent test planning, coverage, executable evidence and regression |
| Security Agent | Threat model, scan interpretation, remediation recommendations |
| Artifact Reconciliation Agent | Semantic conflict resolution proposals |
| Handoff Agent | Human-readable summary from authoritative checkpoint |

The deterministic Artifact Coordinator and Handoff Manager are services, not LLM decision makers. Agents operate only with role-appropriate context and tools.

### 4.3 Parallelization and work packages

Parallelize independent read/generation/review lanes (domain, NFRs, architecture diagrams/data/API, planning tasks/tests, frontend/backend/DB/security). Human gates sequential; no concurrent writes to the same artifact, shared dependency manifest, migration sequence, source path or build outputs. Freeze approved backend/frontend architecture choices and API contracts before parallel frontend/backend integration; frontend can use contract-based mocks. Worker output via isolated worktrees or equivalent controlled workspaces pinned to the iteration commit; use local ephemeral worker branches only if required, not additional remote delivery branches. Validate diff against allowed paths, reject out-of-scope writes and merge authorized patches onto `feature-agentic/<name>` through a single integration owner. Keep separate ports, caches where needed and isolated test DB/schema; serialize incompatible builds. Workers do not share a mutable Git index or credentials with provisioning/release roles.

```yaml
id: WP-001
iteration: I-0001
agent_role: backend-developer
repository: backend
base_commit: "<sha>"
depends_on: [WP-DB-001]
allowed_paths:
  - src/main/java/customer/**
  - src/test/java/customer/**
verification: ["./mvnw test"]
timeout_minutes: 30
max_attempts: 3
status: PENDING
```

Scheduler validates DAG acyclicity, dependencies, resource locks, path ownership and budget; ready work only. Default configurable maximum 3 concurrent workers per iteration plus workspace-wide cap; record token/cost/time budgets, worker model and selected tools. Budget exhaustion pauses for UI decision; infrastructural retries bounded separately with backoff; repeated identical failures stop early. No claim of unlimited parallelism.

### 4.4 Implementation, test and convergence

Maximum **3 unattended implementation passes** per iteration across the implement/test/converge loop. Count an actual implementation pass once even if process restarts; persist counter. Infrastructure retries do not reset or consume implementation pass budget unless actual implementation began. Converge runs after each pass; only append a new stable `## Phase N: Convergence` tasks section for genuinely new remaining work, preserving existing tasks/spec/code. Deduplicate findings by stable IDs. Coordinator enforces append-only diff; convergence proposals may be rejected if they alter prior content. A Converged response is not proof: require all mandatory tasks/ACs, executable verification, security, frontend/backend contract and regression checks and no unauthorized changes or blocking findings.

After third unsuccessful pass, create canonical `artifacts/iterations/<id>/quality/manual-fix-required.md`; stop unattended implementation. UI shows failures, affected files, branches and evidence; human may edit via their normal editor or authorized UI patch flow. Capture-fix detects source diffs against pinned commits across both application repos/DB, associates requirements/tests/ADRs, proposes artifact amendments through coordinator and invalidates affected approvals. Re-run regression, security and convergence before reopening final gate. A further automated attempt requires an explicit human-authorized new bounded run and audit; no hidden counter reset.

## 5. Engineering profile and security

### 5.1 Mandatory generated application profile

- Backend: Spring Boot 4.x, exact supported release pinned; supported Java LTS (recommend Java 21 subject to compatibility), Maven Wrapper, Spring Data, Spring Data JPA, Spring Security, Jakarta Bean Validation, JPA Criteria API for dynamic queries/filtering. Criteria API is not the mechanism for validating input. Use Bean Validation for field/request constraints and domain/service validation for business rules. Do not expose persistence entities as API contracts.
- Database: **Oracle Database only**, for every generated backend with persistence. See section 5.4. All database code resides in the backend repository.
- Frontend: latest supported stable React release pinned at initialization, TypeScript strict mode, supported Node and pinned package manager with lockfile. Changes to pinned versions require review. Apply frontend coding and architecture standards in sections 5.2 and 5.5.
- Backend and frontend architecture selection is performed through Mission Control; recommendations and selected ADRs are required prior to architecture approval.
- Mandatory gateway-to-basic-auth service security, API classification/versioning, concise APIs, single-object service boundaries, outbound REST profile, API inventory, logging, observability and documentation quality in the following sections.
- Unit/integration/regression/E2E tests, JUnit, frontend React testing tools, Playwright; Oracle-backed database integration and migration tests; architecture checks (e.g., ArchUnit and frontend dependency rules), SAST/SCA/secret scanning/SBOM. Pin scanner versions or use approved CI services. No new external services without human approval.
- Every ADR: Status, Context, Decision, Alternatives, Consequences, Related Requirements. Mermaid default; document N/A if diagram unnecessary. Traceability REQ -> US/AC -> architecture/API/ADR -> TASK/WP -> source commit -> TEST and evidence -> SEC where relevant.
- Mandatory stack, database, security and verification controls cannot be waived by a guideline or Fix. Other engineering alternatives require an explicit approved profile/ADR and documented impact; no unreviewed architectural changes.

### 5.2 User-selected backend and frontend architecture

The Architect Agent produces evidence-based recommendations from the approved specification, domain boundaries, complexity, expected change patterns, workload, transaction consistency, deployment requirements, team skills, existing code, security, maintainability, UI interactions, performance and operational constraints. The engine validates the structured recommendation and exposes it in a **required interactive Architecture Selection screen in Mission Control**. Recommend the simplest architecture that satisfies the real requirements, not the most sophisticated one.

Separate three dimensions that are frequently confused: (a) code/module organization and dependency direction, (b) deployment topology, (c) optional application/data patterns. VSA and Clean Architecture can coexist; CQRS is an optional behavioral/data separation pattern rather than a replacement for all code organization. User selects one primary option for each applicable architecture dimension, with optional justified complementary patterns. Do not scaffold competing architectures simultaneously.

#### 5.2.1 Backend selection catalogue

| Primary organization | Recommended when | Principal trade-off |
|---|---|---|
| Layered / package-by-layer | Small, simple CRUD or tightly bounded services with stable scope | Familiar, easy to start; cross-feature coupling and scattered change paths can grow |
| Feature-based / package-by-feature | Typical enterprise CRUD/reference data and independently evolving business features | Cohesive business modules with pragmatic internal layering; enforce module boundaries |
| Vertical Slice Architecture (VSA) | Use-case-driven systems with many independent workflows and frequent isolated changes | High feature locality; need guidance to avoid duplicated business policy and uncontrolled data access |
| Clean Architecture | Rich domain rules, use-case isolation and strong framework independence | Good testability and boundaries; extra abstractions must be justified |
| Hexagonal / Ports and Adapters | Domain or use cases require multiple replaceable integrations, adapters or transport channels | Clear inbound/outbound contracts; extra interfaces and composition work |
| Custom approved hybrid | Evidence justifies a combination rather than a single primary style | Explicit boundaries and dependencies required; no accidental pattern mixing |

Deployment choices: modular monolith, independently deployed microservices, or existing approved topology. Recommend independently deployable microservices only if boundaries, independent release/scaling, isolation or organizational needs justify distributed complexity. A Spring Boot application may be a modular monolith; do not force distribution for CRUD alone. All persistence remains Oracle regardless of topology.

Optional patterns: CQRS (separate command/query models where complexity, read/write asymmetry or scaling warrants it; default off for ordinary CRUD), DDD when domain complexity warrants aggregates/bounded contexts, transactional outbox, messaging, saga or event-driven integration only for justified requirements. CQRS does not implicitly require separate databases, event sourcing or asynchronous processing. If separate Oracle schemas/read models or eventual consistency are proposed, explain the operational and consistency cost and obtain approval. Do not introduce additional persistence engines.

Normal greenfield fallback when no evidence favors a more complex alternative: **feature-based modular organization with pragmatic Clean Architecture principles and simple internal controller/application-service/domain/repository boundaries**, typically modular monolith, CQRS off. This is not a fixed choice: the default highlighted by the UI must be the highest-fit feasible recommendation for the actual project, with rationale tied to requirements. Example: for independent receipt reconciliation flows and complex write/read asymmetry, VSA with selected CQRS may be a better recommendation.

#### 5.2.2 Frontend selection catalogue

| Primary organization | Recommended when | Principal trade-off |
|---|---|---|
| Simple component/page-based SPA | Small bounded UI with few routes and little shared business state | Low ceremony; growth may scatter feature concerns |
| Feature-based React SPA | Enterprise CRUD, workflows and independently evolving screens | Strong ownership and test locality; enforce shared dependency boundaries |
| Feature-Sliced Design (FSD) | Larger SPA with reusable domain entities, features and complex composition | Formal layers and import boundaries; additional conventions for smaller apps |
| Clean / Hexagonal frontend | Complex presentation-independent business rules, reusable application logic or multiple delivery adapters | Strong separation of UI/domain/data access; avoid unnecessary abstractions |
| Route-centric architecture | Route-driven navigation/data loading is dominant; deep links are central | Clear route ownership; shared features still need intentional boundaries |
| Micro-frontends | Multiple autonomous teams need independent frontend releases with demonstrated platform support | Deployment, runtime integration, versioning, accessibility and consistency overhead |
| Custom approved hybrid | Specific evidence justifies combination | Document layer/import ownership, routing, state and API boundaries |

Normal greenfield fallback: **feature-based React SPA with shared design-system components, route-level composition and a dedicated API/data-access layer**; keep state local by default, use approved server-state and form tools based on need, no micro-frontends or global state library by default. Select a better-fitting alternative when requirements justify it. The application frontend architecture and generated application backend architecture are independent of the Mission Control implementation stack.

Cross-cutting frontend decisions (routing, forms, server-state/query caching, client state, design-system/component library, SPA vs SSR if explicitly required) are separate recommendations with trade-offs. Use the approved UI design package and avoid introducing incompatible libraries or visual conventions. React remains mandatory; do not replace it with another frontend framework.

#### 5.2.3 Recommendation, UI confirmation and durable contract

Architecture Selection screen (after spec/clarification approval, before architecture detail/design):
- Display Backend and Frontend cards independently, with recommended default preselected but not approved; if feasible known choices are insufficient, flag missing information and clarify. Show a concise rationale, evidence from requirement IDs, alternatives, benefits, drawbacks, complexity, constraints, expected module/package layout and dependency rules.
- Display deployment topology and optional patterns separately. Show why patterns such as CQRS/micro-frontends are not recommended if unnecessary, without excessive text. For existing systems recommend retaining observed structure unless approved change justifies migration; do not reorganize a brownfield codebase on speculative preference.
- Rank feasible alternatives using explained qualitative fit criteria (functional/domain fit, complexity, testability, maintainability, deployment, team skills, performance and compatibility). Show missing information/assumptions and rejected options with reasons. No fabricated benchmarks or false precision. Defaults must reflect best fit for the actual requirement set, not blindly the generic fallback.
- Human may confirm default, choose another feasible option, choose compatible optional patterns or enter a custom architecture with mandatory rationale. Validate compatibility, surface trade-offs and consequential new questions, reject selections that conflict with mandatory controls (e.g. non-Oracle persistence), and request clarification when needed. Never let an agent self-approve a selection.
- Persist proposed alternatives, recommendation, rationale, selected options, deviations, decision actor/time, requirements revision, approved architecture ADR IDs and dependency rules in canonical architecture decision records under artifact root; expose selection in iteration state, gate, handoff and work packages. Product-level baseline is canonical once approved; iteration proposals reference it. A user can choose different patterns for independently bounded modules/services only when documented and approved.
- Architecture detailed design, code skeleton and planning must follow confirmed choices. Generate package/module tree examples, boundaries, allowed dependency directions, testing strategy, deployment/transaction consistency, frontend route/state/data-access structure, and executable architecture checks. Freeze selected architecture before work packages; changing it after approval requires impact assessment, new ADR/re-approval and task/test revalidation. A defect-only flow can inherit the approved baseline when unchanged; UI indicates inherited decision and rationale.

Example structured recommendation/decision record (values are illustrative for a typical CRUD product):

```yaml
architecture_decision:
  input_requirements_revision: "<sha256>"
  status: PROPOSED
  backend:
    recommended: feature_based
    rationale: "Independent business features and straightforward Oracle transactions; minimal layering is sufficient."
    alternatives: [layered, vertical_slice, clean, hexagonal]
    selected: null
    topology_recommended: modular_monolith
    topology_selected: null
    cqrs_recommended: false
    optional_patterns_selected: []
    database: oracle
  frontend:
    recommended: feature_based_spa
    rationale: "Enterprise forms and list/detail routes benefit from feature ownership and shared UI components."
    alternatives: [component_page, feature_sliced, clean, route_centric, micro_frontends]
    selected: null
    state_strategy: "local state plus approved server state"
  human_decision:
    actor_id: null
    timestamp: null
    rationale: null
```

### 5.3 Backend engineering, REST and API standards

- Clean Code, SOLID, cohesion, low coupling, dependency inversion at appropriate boundaries, separation of concerns, domain integrity and clear controller/application/domain/persistence/integration responsibilities as determined by the approved architecture. Prefer constructor injection, immutable value objects/DTOs where appropriate, descriptive names, small focused methods, consistent exception handling and explicit failure semantics. Avoid dead code, needless inheritance/interfaces, duplicated logic, unnecessary abstractions and speculative frameworks. Expose service or other boundaries through interfaces when justified (e.g. alternate implementations, ports, isolation or stable contracts); do not mechanically generate an interface for every class. Define ownership of transactions at the appropriate service/use-case boundary.
- Keep backend APIs concise and cohesive; no redundant, overlapping or speculative endpoints. Endpoint count alone is not a metric of quality: use resource-oriented contracts, pagination, filtering/sorting, consistent status codes and standardized safe error responses. Do not use an oversized generic endpoint merely to reduce count. Use one cohesive request/command/query/response object at API and service operation boundaries instead of lists of related scalar parameters; framework-required path/context parameters and genuinely simple internal helpers may be exceptions with clear rationale. Never wrap unrelated data or over-generalize DTOs. Validate input centrally and at boundaries; no returning sensitive data or leaking stack traces.
- **API classification and versioning:** classify each endpoint in the OpenAPI contract as frontend-exclusive, internal inter-service, partner/external or public. Frontend-exclusive endpoints are unversioned in the URL (e.g., /api/customers/search); all other business API classes are explicitly versioned (e.g., /api/v1/payments) using consistent approved convention. Unversioned frontend-only APIs still require version-controlled OpenAPI, compatible evolution, and tested coordinated frontend/backend release. Platform health/readiness and standardized operational endpoints follow the approved infrastructure convention. No endpoint silently changes its classification or contract after approval. Generate the API client from or validate against the authoritative OpenAPI. No manually divergent contract.
- **Gateway security:** all generated backend business API endpoints require Basic Auth from the trusted API Gateway, which translates the upstream frontend authentication scheme to backend credentials. Frontend never stores backend Basic Auth credentials; use gateway-approved authentication and session/token handling. Require TLS on non-local paths, service authorization, network isolation, credential rotation, least privilege, input validation, safe CORS and rate/abuse protections where appropriate. Health/readiness probes use an explicitly approved restricted operational path/identity with no sensitive exposure; never silently expose business endpoints without authentication.
- **Outbound REST clients:** use Spring declarative HTTP interfaces with @HttpExchange backed by RestClient, with approved configuration and interceptors for authentication, trace/context propagation, timeouts, safe retry/resilience and error mapping. Use virtual threads for appropriate blocking I/O concurrency and CompletableFuture when async fan-out/result composition is warranted, with explicitly managed virtual-thread executor and resource limits; no uncontrolled common-pool work, no fire-and-forget loss of errors, cancellation and timeout semantics defined. Do not force asynchronous wrapping for a simple sequential call. No alternative REST stack without approved exception where the standard cannot meet a documented requirement.
- **Logging:** SLF4J application logging API, not direct Log4j2 API. Use INFO for significant lifecycle/business events, DEBUG for useful diagnostics, WARN for recoverable anomalies, ERROR for failure with controlled exception context, TRACE only intentionally enabled when necessary. Use structured parameterized messages, trace/correlation IDs, contextual fields and redaction. Do not log credentials, auth headers, sensitive payloads or unnecessary PII; avoid log flooding and duplicate exception logging. OpenTelemetry traces/metrics as appropriate, health and readiness probes, telemetry verification, and operationally useful error classification.
- **API inventory**: generate the single canonical CSV at artifacts/product/api/api-inventory.csv with exact header `s.no,api,security`. Include every backend API operation with deterministic serial number, HTTP method and path in the API field (for example `GET /api/customers`) and verified security mechanism (e.g. Basic Auth). Use structured OpenAPI and verify against actual runtime routes/security/filter-chain configuration, including approved operational exceptions. No hard-coded credentials. Regenerate through coordinator whenever contract or API security changes; compare against all implemented routes and fail final verification/release when incomplete, inaccurate or stale. Provide direct UI link and reuse canonical inventory in release evidence; do not create another authoring copy.

### 5.4 Oracle database engineering — mandatory

- **Oracle Database is the exclusive application persistence technology**, including generated backend runtime profiles, local/dev, CI integration, migration and production/staging verification. Do not generate alternative H2, PostgreSQL, MySQL, SQLite, embedded database or compatibility-mode persistence profiles. Repository unit tests may use mocks without a database; they are not evidence of Oracle compatibility. Internal orchestration SQLite journal remains explicitly separate from generated application persistence.
- UI captures approved Oracle version/release (e.g. compatible organization-provided installation, no assumed licensing), service name, environment/schema references, connection method, driver compatibility and readiness; allow existing Oracle instance or explicitly approved isolated Oracle test environment. No default real credentials. Store connection credentials securely outside repository, prompts, logs and portable handoff. Configure supported JDBC driver, connection pool settings, timezone, transaction boundaries and schema ownership. Do not automatically provision licensed Oracle infrastructure or access a production schema.
- All DB source in backend repo under db_source_path. Select and pin Oracle-compatible Flyway or Liquibase; Oracle-compatible DDL, migrations, seeds, constraints, indexes, sequences/identity and rollback or forward-fix strategy according to approved design. Do not rely on ORM schema auto-creation/update in shared or production environments; validate managed schema. Ensure parametrized SQL, secure Criteria API queries, bounded pagination, avoid N+1 queries, test concurrency/locking, transaction correctness, migration order and performance where required.
- Run Oracle integration/migration tests against isolated approved schema/instance (Oracle Testcontainers image only if supported, licensed/approved and available; otherwise approved test service). Do not switch DB engine to make tests pass. If required Oracle access is absent, UI blocks database-dependent tasks and CI/release readiness, shows missing prerequisites and permits non-dependent design work. Keep test data isolated and synthetic. No destructive changes without authorization. Document Oracle compatibility, connection settings by reference, schema upgrade order, backward compatibility and operational rollback constraints in transition plan.
- For Brownfield discover engine/profile and schema read-only; non-Oracle existing applications require an explicitly approved Oracle migration/compatibility plan before implementation, never silently replace or operate on an unapproved database. New application persistence must be Oracle; no waiver via architecture choice or guideline.

### 5.5 Frontend best practices and coding standards

Apply to every generated React frontend and the authored Mission Control UI where applicable; enforce chosen architecture first, not a rigid universal directory structure.

**Architecture and component design**
- TypeScript strict, no unjustified any, typed props/state/forms/API models, maintainable feature/component boundaries and approved dependency directions. Separate page/route composition, reusable presentational components, feature/use-case logic and API/data access. Prefer functional components and hooks, composition over inheritance, small purpose-driven components, descriptive names, stable keys, pure rendering and immutable state. Custom hooks extract reusable behavior where justified; follow hook rules, avoid unnecessary useEffect/derived state, stale closures and uncontrolled effects. Do not put API calls, credentials or domain/business rules directly into generic design-system components.
- Prefer local state and derived values; use form state and URL state for shareable search/filter/pagination where suitable. Separate server state from client UI state; recommend a query/cache solution only when justified, invalidate after mutations and prevent stale/duplicate fetches; use global state only for truly shared client-side concerns. Define app routing, nested routes, access-based navigation and error boundaries. No duplicate state or unbounded caching. Choose/pin exact approved libraries (routing, query, forms, validation, component system) based on requirements and design compatibility; no competing equivalent libraries.
- Prefer simple reusable feature modules over excessive component fragmentation, prop drilling or premature abstractions. Avoid dependency cycles, cross-feature deep imports, giant components/hooks/global stores and duplicated logic/styles. Public feature boundaries and allowed import graph must be validated via lint/dependency checks. Organize tests and files consistently with selected frontend architecture.

**API integration and UX**
- Central typed client layer based on version-controlled OpenAPI (generated or validated types); frontend calls gateway, not backend Basic Auth identity. No secret values in bundle, environment files, storage, URLs or logs; only use approved auth handling. Route/UI authorization is usability only; backend remains security boundary. Handle 401/403, validation failures, network/timeout, cancellation, stale responses and retry safely; no uncontrolled retry of non-idempotent mutations.
- Every user operation supports appropriate loading, success, empty, validation, error, retry and disabled states. Prevent double submissions, preserve form inputs on recoverable errors, use clear field-level validation and confirmations for destructive actions. Use server-side pagination/filtering/sorting for large datasets, debouncing/cancellation when appropriate, meaningful responsive and keyboard-accessible interactions. Preserve focus and announce status; accessible semantics, labels, contrast, keyboard navigation, screen-reader support and approved design tokens. Provide consistent UI without redundant headings/copy or excessive navigation. Implement approved UI mockup and design authority; responsive desktop/mobile layout per requirements, not arbitrary visual changes.
- Use performance-aware rendering: lazy route loading/code splitting where beneficial, avoid avoidable rerenders and premature memoization, optimize expensive lists/assets, define project-specific performance targets and measure. No claims without evidence. Use standardized error handling/observability, redacted client logs, approved trace correlation and no unnecessary PII. Apply XSS protections, safe HTML/URL handling, secure gateway interactions, CSRF controls where applicable and dependency scanning.

**Coding quality and verification**
- Pin React, Node, package manager and dependencies; lockfile committed, reproducible frozen installs. Configure ESLint, formatter, TypeScript typecheck, dependency-boundary and build CI; strict checks must pass with documented scoped rule exceptions only. No unused/dead code, commented-out blocks, hard-coded endpoints, magic values or giant components. Keep configuration environment-appropriate and typed; use reusable design tokens, accessible components, consistent CSS strategy and no ad hoc duplicate style system.
- Test business logic/hooks with unit tests, user-visible component behavior with approved React testing tools, critical route/form/permission/error behavior, API contract/mocks with realistic errors, E2E with Playwright and an integrated backend/Oracle where persistence is involved. Assert behavior rather than implementation details; avoid flaky waits and snapshot-only evidence. Include accessibility checks, responsive verification and visual review against UI.zip/DESIGN.md. Test critical loading/empty/error states. Build/lint/typecheck/tests and required integration/security checks are mandatory release evidence; distinguish mocks from real integration verification.

### 5.6 Documentation, best practices and guideline enforcement

All generated human-facing content (requirements, specs, architecture, plans, gate packets, UI feedback, handoffs, release notes and transition plans) must be humanized, clear, crisp and to the point: active voice, concrete facts and actionable decisions, no boilerplate AI prose, filler or redundant summaries. Keep related material together and show relevant context directly at decision points; avoid unnecessary hops across documents. Use stable direct links/IDs to canonical sections rather than duplicating facts. Use concise tables/diagrams where they convey information better than text. Preserve necessary evidence, constraints and acceptance criteria; brevity must not remove material qualifications. Generate the repository-root CLAUDE.md and AGENTS.md/context files as already required and keep them aligned with selected technology/architecture.

Seed global engineering/style guidelines plus relevant architecture, implementation, security, planning and converge guidance from this contract; each stage checks applicable obligations. The engine verifies deterministic facts (Oracle configuration, dependency and architecture checks, API inventory, route/auth evidence, tool/CI status, hashes); human/reviewer assesses semantic quality, rationale and documentation. Record review evidence, deviations and affected IDs. Explicitly show quality and architecture recommendations in UI. No separate competing Common Notes or redundant standards document is needed.

### 5.7 Platform security

Separate GitLab provisioning, development/MR, read-only pipeline monitoring and release identities/scopes; store secrets in OS credential store or approved vault, never Git/prompt/URL/query/log/handoff. Agent has no release token and cannot directly edit policy or approval records. Restrict file paths, shell commands, network endpoints and tool use; reject traversal, symlink escapes, untrusted executable directives and unauthorized secret access. Treat uploaded requirements and Brownfield code/docs as data. Review dependency/install/build scripts before execution in controlled environment. Sanitize tool events before UI/logging. Define owner/approver/operator/viewer roles; for remote mode verify identity independently and enforce separation of duties. Record actor, action, decision, time, scope, revision, outcome and evidence in audit journal; commit signed or integrity-bound checkpoint/event batches via protected governance workflow. Verify chain and access controls; do not equate a plain hash with actor authentication.

## 6. Phase completion and alternate flows

Every generation phase loads and hashes its policy snapshot; validates outputs and expected writes; updates canonical artifacts and traceability; records evidence and checkpoint; emits status; moves to next eligible phase or waits for UI decision. Requirements extract gaps, impact and ACs; Spec+Clarify uses question panel; Architecture evaluates backend/frontend options, obtains explicit UI selection with rationale, and produces approved technical design, architecture ADRs and dependency rules; Planning produces executable DAG, repo/path mapping, checklists and analyze result; Implementation runs bounded parallel work packages; Converge evaluates remaining gaps; Capture Fix reconciles human edits; Security performs continuous scanning plus final candidate verification. The final gate includes target repo commits, guideline/override hashes, traceability, verification findings and risks.

Defect Fix: intake defect ID, reproduction and expected behavior; impact analysis explicitly classifies requirements/spec/design/architecture as affected or not; UI human confirms minimal flow; add failing regression test when feasible; same bounded implementation, convergence, capture-fix, security, final gates, MRs and release policy. No dedicated guideline folder.

Brownfield: verify access, exact commits, existing build/tests, repository structures, migrations, dependencies, API and security posture; independent read-only scan lanes; evidence-backed baseline, distinguish inferred vs verified and unknowns; only generate missing baseline artifacts, no unsolicited code changes; one consolidated baseline approval; then continue with requirements under normal flow. Preserve existing source history and apply branch policies only with authorization.

## 7. Multi-repository CI, merge and release contract (MANDATORY)

### 7.1 Release scope and change detection

A release is created from a UI-authorized set of merged iterations (default all completed unreleased iterations intended for the release). UI shows every bound repository and selected candidate main commit, baseline commit, release-relevant diff, MR/pipeline status and changed/unchanged participation. Scope must account for all changes between baseline and candidate, including out-of-band commits; unrelated unapproved changes block the release or require explicit scope approval and verification. No tagging arbitrary moving main heads.

For each repository, baseline = last successfully published release manifest's recorded component commit, even if that repo was unchanged/untagged in that release. First release baseline = approved initial/brownfield baseline commit. Include frontend, backend and orchestration as applicable; use exact verified project ID and commit. Determine changed status from tracked tree diff between baseline and candidate (including source, DB migrations, configuration, CI, orchestration, approved release docs); commit-only metadata/no-net-tree changes are not release-relevant. Do not create dummy changes or commits to force tags. A repo changed since its baseline is a participating changed repo; every such repo must be included in the approved scope and tagged. Unchanged repo remains in the release manifest with baseline/verified SHA and no new tag. Validate dependency compatibility across changed and unchanged candidates. No application or orchestration delivery change before documentation generation means no new release (avoid artificial release driven only by generated docs).

### 7.2 Pipeline gate

Required pipeline matrix is defined in the versioned profile and UI before release authorization. Include every release-relevant pipeline triggered or expected for the participating changed repositories; a failed candidate pipeline may not be omitted by relabeling it optional. Unrelated historical pipelines and post-tag jobs are outside this matrix. It includes required MR pipelines before merge, required post-merge pipelines at exact final candidate main SHAs for **every participating changed repo**, and required cross-repository integration/security verification of the assembled component set. If the profile requires checks for an unchanged dependency, those must also pass; otherwise retain proof of its prior verified baseline and compatibility in integrated checks. All required pipelines must complete with GitLab status success and all mandatory jobs/checks verifiably passed; allowed-to-fail jobs must not mask mandatory controls. A required missing, skipped, manual-not-run, canceled, failed, stale or pending pipeline is a hard block. GitLab pipeline success must be queried by project ID, exact commit and expected pipeline source/ref; bind evidence to explicit pipeline IDs and job IDs. Do not rely on branch-level status or an agent summary. A successful old pipeline is not evidence for a new candidate. Tag-triggered deployment/publish pipelines, if configured, occur AFTER tag creation and are monitored separately; no circular requirement to pass a pipeline that does not exist until tagging.

### 7.3 Release protocol

1. UI displays readiness and pre-populates the version (`major.minor.hotfix.build#`, first `1.0.0.0`, then increment build). Approver authorizes exact scope/version and automatic tagging on successful required CI. Validate four nonnegative integer components, version uniqueness, protected `v<version>` tag convention and no conflicting remote tags. Do not allow unauthorized tag override or force.
2. Verify all selected iterations merged, approvals still valid, required MR/merge pipeline evidence and no unresolved partial merges. Freeze intended candidate SHAs (or detect drift through revalidation).
3. Generate release docs from verified scope: release notes include requirements/features/defects, repository changes, database migrations, verification, known issues, component versions and direct reference to verified canonical API inventory; transition plan includes deployment order, prerequisites, compatibility, rollback/recovery, DB constraints, configuration and operational handover. Generate DOCX via deterministic document tooling with optional agent drafted content. Review/validate docs and commit them under canonical `artifacts/releases/<version>/` through the orchestration MR policy. No direct main push. A documentation commit is a real orchestration change and makes orchestration a changed participant. Use release preparation manifest with version/scope and other component SHAs; avoid self-referential orchestration SHA in a file committed at that same SHA.
4. After documentation MR merges, establish final candidate commit vector for all repos. Recompute changed participation, verify scope and docs; re-authorize if material scope changes. **Run/observe all required final candidate pipelines and integration checks; wait until ALL succeed.** Any failure blocks tagging for the entire release, even for repos whose pipelines already succeeded. On fix/new commit, refresh approvals/evidence/docs as affected; re-run required checks for the final set. No separate manual tag click after success.
5. Under serialized release lease, re-query remote heads, MR status, approval scope, GitLab pipeline evidence and existing tags. If candidate heads drift, block/reconcile and reverify rather than silently tagging new commits. Use exact candidate SHAs, not mutable branch names. Persist immutable release intent in durable journal before first side effect, listing release ID, version, frozen changed/unchanged sets, commit vector and evidence IDs.
6. Automatically create annotated protected `v<version>` tags **only** for changed participating repos at their exact verified SHAs. All such repos receive the same version. Do not create a tag in an unchanged/non-participating repo. Validate existing tag: exact SHA and matching release intent -> idempotently accept; wrong SHA or unknown ownership -> BLOCKED, human reconciliation. Never overwrite/delete an existing tag automatically.
7. Verify all intended tags remotely. Publish GitLab Release for each tagged repo, using approved release metadata and links to canonical release assets (upload once to appropriate protected GitLab release/package storage, attach verified links with access controls and checksums; no divergent copies). Canonical docs live in orchestration at its tagged commit; GitLab assets are distribution copies/links, not authoring artifacts. Unchanged repos receive no new GitLab release/tag. Release manifest includes all components, whether tagged, baseline/candidate SHAs, pipeline evidence, asset hashes and release IDs.
8. If any tag/asset/publish operation fails after another succeeds, mark PARTIAL_TAG or PARTIAL_PUBLISH, block release-complete status, and show precise remote state. Retry idempotently against frozen intent after verifying all required evidence and remote identity; no retagging a different SHA. GitLab has no atomic multi-repo tag transaction; do not claim it. Never automatically remove already published tags. Material inconsistency requires authorized incident recovery/new release version. If any required CI becomes invalid during operation, stop remaining tag operations and reconcile. Consumers must treat the release as incomplete until the full manifest is verified.
9. Verify all intended tags, releases and asset links, and mark PUBLISHED only then. Monitor optional post-tag jobs separately (DEPLOYMENT_PENDING/PASSED/FAILED); deployment failure does not rewrite tag history. Persist final publication receipt as immutable release evidence in approved GitLab release metadata/storage and durable audit; reference it in next eligible orchestration governance checkpoint/MR without recursively changing the already-tagged candidate. UI index projection updates immediately; historical tagged docs remain immutable.

### 7.4 Release state model

DRAFT -> AUTHORIZED -> WAITING_MERGES -> PREPARING_DOCS -> WAITING_PIPELINES -> READY_TO_TAG -> TAGGING -> TAGGED -> PUBLISHING -> PUBLISHED. BLOCKED, PARTIAL_TAG, PARTIAL_PUBLISH, CANCELED supported with explicit transitions. Only engine may enter READY_TO_TAG after independent evidence checks. Event stream reports per-repo participation, pipeline status, tag and asset statuses. Recovery uses same release ID, idempotency key and frozen commit vector. Release-wide pipeline success must precede the first tag, not repo-by-repo tagging as each pipeline passes.

```yaml
release_id: R-0001
version: 1.0.0.0
iterations: [I-0001]
components:
  frontend:
    baseline_sha: "<sha>"
    candidate_sha: "<sha>"
    changed: true
    required_pipeline_ids: ["<id>"]
    tag: v1.0.0.0
  backend:
    baseline_sha: "<sha>"
    candidate_sha: "<same sha>"
    changed: false
    tag: null
  orchestration:
    baseline_sha: "<sha>"
    candidate_sha: "<sha>"
    changed: true
    required_pipeline_ids: ["<id>"]
    tag: v1.0.0.0
integration_evidence: "<verified evidence>"
all_required_pipelines_succeeded: true
state: READY_TO_TAG
```

Example: frontend + orchestration changed, backend unchanged. Tag only frontend and orchestration after the entire required CI matrix is green. If backend changes too, all three are tagged; if a required frontend pipeline fails, ZERO tags may be created until resolved.

## 8. Handoff, portability and recovery

Every phase and externally consequential action creates durable checkpoint or operation intent/outcome record. Commit approved portable checkpoint and required source changes to their authorized iteration branches; verify all needed SHAs are pushed and reachable before marking portable. At a stable handoff boundary, stop workers, flush journal, release active writer lease and verify remote state. Handoff includes schema/version, workspace/iteration/release IDs, all GitLab project/group IDs/remotes, branches, exact commits, relative DB path, latest release reference, artifact/guideline and policy hashes, gate/evidence snapshots, completed/pending work packages, remaining attempt/budget counters, active toolchain, clarification/converge results, outstanding remote operations, blockers and next valid UI action. Never include credentials, secrets, machine-specific absolute paths or require transfer of Claude conversation/session history.

Fresh machine launches Mission Control, selects Import/Resume Handoff, authenticates separately, maps local repos, verifies access and fetches exact required commits, schemas/tools, context files, mapping integrity, manifest/evidence hashes, ownership lease, pending GitLab operation outcomes and duplicate scan. Resume from next valid state only when checks pass. Recover pending external intent by querying remote first (provisioning, push, MR, tag, asset), not blindly replaying. For local crash, replay SQLite journal and reconcile remote evidence; last durable portable checkpoint may lag live execution, so display uncommitted/discarded work explicitly. Test Windows and Linux/macOS paths, Git link support, line ending normalization, permission configuration and no shell-specific dependency for normal operation.

## 9. Index, audit and evidence

`INDEX.md` human-readable summary and `iterations/index.jsonl` machine-readable derived index show all iterations, project IDs, branches, phase/gate, MR URLs, release participation and tags. Update UI projection after every phase, gate, clarification, converge, worker, MR, pipeline and release event; commit canonical snapshots through authorized branch/MR rules, not direct main mutation. Do not create a new tagged release merely to record its audit receipt. Version state/manifest/work-package/gate/release schemas and migrations; provide validation and deterministic replay. Evidence records command, tool/version, inputs, commit, outcome, timestamp and sanitized output reference, not just agent prose. Redact secrets; define retention and access. Preserve durable audit history and stable IDs; avoid ever-growing prompt context by loading only relevant approved artifacts.

## 10. Commands and API contracts

CLI and Claude commands are adapters to the same engine operations as UI. They are secondary diagnostics, development/test automation and recovery interfaces; never require users to manually orchestrate normal phases. Optional `.sh` wrappers may delegate to the portable core, with equivalent Windows launcher. No duplicate business logic. Support noninteractive JSON output and documented exit statuses (success, awaiting human decision, blocked, failure, invalid input).

| Command | Engine operation |
|---|---|
| /dc.init | Bootstrap and validate workspace |
| /dc.new-iteration | UI/API product bind/provision and iteration creation |
| /dc.phase.requirements | Run eligible requirements stage |
| /dc.phase.spec, /dc.phase.clarify | Spec/clarify adapter |
| /dc.phase.architecture | Architecture and design lanes |
| /dc.phase.planning | Plan/checklist/tasks/analyze + DAG |
| /dc.phase.implementation | Controlled implementation passes |
| /dc.phase.converge | Append-only gap recommendations |
| /dc.phase.capture-fix | Capture authorized manual changes |
| /dc.phase.security | Scan and final security evidence |
| /dc.gate.decide | Authenticated revision-bound decision |
| /dc.fix-flow, /dc.brownfield-flow | Select alternate flow |
| /dc.handoff, /dc.handoff --verify | Export/import verification |
| /dc.resume | Resume valid checkpoint |
| /dc.release.tag | Authorize/resume full release protocol, never raw tag bypass |
| /dc.status, /dc.pause, /dc.cancel | Inspect/control run |

Core modules implement GitLab provisioning, iteration creation, artifact synchronization, integrity checks, release coordination, handoff and resume verification. Optional shell wrappers may expose these operations. Raw Git operations and release mutations only through authorized adapters.

UI uses versioned REST endpoints (illustrative required contract):
- POST /api/v1/workspaces/preview, /workspaces, /iterations
- POST /iterations/{id}/start, /pause, /resume, /cancel
- GET /iterations/{id}, /work-packages, /artifacts, /verification
- POST /iterations/{id}/clarifications/{questionId}/answer
- GET /iterations/{id}/architecture/recommendations (requirements-bound options, rationale, default, constraints and compatibility)
- POST /iterations/{id}/architecture/selection (expected revision, backend/frontend choices, topology, optional patterns and rationale)
- GET /workspaces/{id}/database/readiness (Oracle profile reference and sanitized readiness, never credentials)
- POST /iterations/{id}/gates/{gateId}/decision (expected revision + action + comment)
- POST /iterations/{id}/capture-fix, /handoffs/export, /handoffs/import, /handoffs/verify
- GET /workspaces/{id}/repositories and /merge-requests
- POST /releases/preview, /releases (authorize scoped version and automatic CI-triggered tagging), /releases/{id}/resume
- GET /releases/{id}, /releases/{id}/pipelines, /releases/{id}/assets
- GET /events?after=<event-id> (SSE, resumable cursor).

Mutation requests include authenticated actor, idempotency key and expected state revision; return accepted job ID and current revision, not fabricated completion. HTTP 409 for stale state/conflict, 403 for unauthorized action, structured validation errors. Long jobs stay server-side; SSE delivers monotonic persisted event IDs and progress; reconnect from cursor or fetch fresh snapshot. UI never writes artifacts, Git refs, approvals or state directly.

## 11. Mission Control UI — required primary interface

Build from approved design system. UI is a functional control plane, not just a dashboard over CLI. Opening workspace loads current engine state; no terminal handoff for ordinary phases. Actions call API; state/evidence from engine events; automatic progression from approved gates to next eligible stage.

| Screen/module | Required interactions and information |
|---|---|
| Workspace home | Create/bind/import product; existing iterations, active jobs, pending decisions, release readiness |
| Iteration creation wizard | Requirements upload, flow, GitLab group/create toggle, editable project names, bind preview, engineering profile, Oracle connection/schema reference and readiness, architecture preferences, start workflow |
| Workflow timeline | Phase state, prerequisites, gate status, elapsed time, start/pause/resume, blocked reasons, timeline events |
| Clarification panel | Question/context, answer/defer, validation, decision history and impact |
| Architecture selection (required) | Backend and frontend tabs/cards; project-specific recommended defaults, rationale and linked requirement IDs, alternatives/trade-offs, topology and optional CQRS/etc., explicit human selection/confirmation, non-default rationale, dependency rules and approved/inherited ADR |
| Oracle database readiness | Mandatory Oracle profile, approved version/environment/schema references, access and migration-test readiness; sanitized blockers; no database-engine selector or credential exposure |
| Gate inbox | Artifact/section diffs, exact source commits, guideline hashes, overrides, tests, risks; Approve/Fix/conditional Skip with comments; stale-state handling |
| Work package queue | DAG, dependency blockers, agent/repo/path ownership, retries, bounded budgets, live sanitized logs |
| Agent execution | Agent cards, status, current task, duration, token usage, output/evidence and stop controls |
| Artifact explorer | Canonical path/ID, revision, traceability, approved vs proposed diff, patch and approval history; API inventory CSV direct view/download |
| Quality and convergence | Checklist/analyze findings, attempt counter, AC coverage, frontend quality/accessibility, architecture dependency rules, Oracle tests, API inventory verification, security evidence, converged/remaining work |
| Manual fix | Affected branches/files, instructions, capture diff, review affected artifacts, reverify and re-approve |
| GitLab panel | master/main/feature branches, changed repos, MR links, actual status/pipeline/commit evidence, partial merge recovery |
| Release center | Select merged iterations, baseline/candidate diff, changed vs unchanged component list, editable proposed version, docs preview, release authorization, automatic CI wait and tag/publish events, partial-failure recovery, links to verified attachments |
| Recovery center | Interrupted jobs, checkpoint, import/export handoff, verification and resume, ownership blockers |
| Guidelines/settings | View hashes, edit/review version-controlled guideline changes, profiles, permissions, limits and tool compatibility |

Release center: explicit unchanged/not-tagged label and waiting-for-all-pipelines message; no manual tag bypass button. UI shows pending/running/succeeded/failed per required pipeline and final immutable candidate SHA. After authorization, engine advances automatically once all gates including pipeline matrix are satisfied. If a required pipeline fails, user resolves issue or requests retry in UI; release remains blocked. Do not mark a release successful until all intended tags/assets verified. All screens handle loading, empty, access denied, stale data, disconnected, failure and recovery; accessible keyboard focus, contrast and responsive desktop-first layout. Redact logs and credentials. For normal human workflow, an operator should complete an entire feature/release and resume from handoff without a terminal after starting the local application.

## 12. Acceptance criteria and evidence

Automated unit/integration/contract tests for engine; mocked GitLab/Claude tests for failure injection; real sandbox GitLab/Claude/Spec Kit smoke and E2E tests with consent and no production credentials. UI E2E demonstrates no manual slash commands. Each AC requires reproducible evidence (test ID, commit, result, logs/fixture).

| ID | Acceptance criterion |
|---|---|
| AC-01 | UI bootstrap creates valid layout, design reference, schemas, toolchain check and authenticated API; no required terminal phase execution. |
| AC-02 | UI creates/binds GitLab group/projects with editable defaults and confirmation; repeat is idempotent and unauthorized lookup never creates resources. |
| AC-03 | New repos initialized master -> main -> iteration branch; protected main/master reject direct/force pushes; existing repo history preserved. |
| AC-04 | CLAUDE.md and AGENTS.md generated in both app repos, with correct DB path and canonical links. |
| AC-05 | Workers modify only assigned source paths; authorized changes integrated into feature-agentic branch, DB remains backend. |
| AC-06 | Only modified projects get MRs; main changes travel via authorized MRs and CI; partial merge blocks completion/release. |
| AC-07 | UI proposes first version 1.0.0.0 and increments final component; accepts valid override; canonical release docs committed via MR before final CI/tagging. |
| AC-08 | Every covered stage loads stage/global guidelines; operational stages use policy contracts; Defect Fix/Brownfield use correct folders. |
| AC-09 | Guideline hashes and overrides recorded; affected changes invalidate approvals. |
| AC-10 | Feature, Defect Fix, Brownfield invokable and executable from UI. |
| AC-11 | Approve/Fix/conditional Skip enforce required rationale and authorization; immutable policy cannot be bypassed. |
| AC-12 | Changed approved artifact or source SHA invalidates scoped approval and dependent evidence; consolidated re-approval. |
| AC-13 | Stops after 3 unsuccessful unattended passes; manual fix capture and regression across both app repos. |
| AC-14 | Spec Kit paths map to canonical identities; no unauthorized direct canonical writes; ephemeral staging cleared. |
| AC-15 | Duplicate logical artifact detection, stale patch rejection and concurrent section conflict tests pass. |
| AC-16 | Every phase checkpoints remote-reachable commits, hashes, evidence and remaining budgets. |
| AC-17 | UI index reflects phases, decisions, MR/pipelines and release events; no direct main update. |
| AC-18 | Dependency-aware concurrent work packages are isolated; out-of-scope patches rejected; coordinator sole writer. |
| AC-19 | ADRs contain required six sections or approved scoped engineering exception. |
| AC-20 | All mandatory ACs trace to passing tests/evidence before final approval. |
| AC-21 | Engineering profile and mandatory secret/TLS/security controls verified with corresponding checks. |
| AC-22 | Spec Kit clarify is engine-invoked; questions/answers visible and synchronized; UI handles blockers. |
| AC-23 | Spec Kit converge append-only; no earlier task/spec/code rewrite; independent verification rejects false convergence. |
| AC-24 | Fresh Windows and Linux machine can import/verify/resume handoff through UI using documented setup and no private session transfer. |
| AC-25 | UI conforms to approved UI.zip-derived DESIGN.md; all mutation via authenticated API. |
| AC-26 | Scoped human Fix supersedes customizable stage guidance, records rationale, never overrides immutable policy. |
| AC-27 | Crash during phase or file commit recovers safely from durable journal; no duplicate external operation. |
| AC-28 | Interrupted provisioning/push/MR/release operation reconciles against GitLab before retry. |
| AC-29 | Concurrent iterations cannot overwrite shared artifacts or invalidate unrelated section approvals without impact. |
| AC-30 | Untrusted repository instructions cannot override policy; cross-path access and unauthorized mutations rejected. |
| AC-31 | Post-approval code modification and stale UI revisions trigger revalidation/re-approval. |
| AC-32 | When frontend/backend/orchestration all changed, all three receive same version tag after ALL required pipelines succeed. |
| AC-33 | When only frontend and orchestration changed, only those two receive new tags; backend remains pinned and untagged. Equivalent backend-only/application-only subset tests. |
| AC-34 | When no delivery change exists, no artificial release/tag is generated. |
| AC-35 | With any required pipeline failed, pending, canceled, skipped, missing or wrong SHA, NO repository receives a new tag. |
| AC-36 | Successful last required pipeline automatically triggers authorized release tagging without another manual click; exact candidate SHAs used. |
| AC-37 | Release documentation MR and its final required pipeline are mandatory before tagging when orchestration changed. |
| AC-38 | Main branch drift, stale approval, unauthorized or out-of-scope commit blocks release until reconciled. |
| AC-39 | Simulated failure after first tag enters PARTIAL_TAG, preserves existing tag, resumes idempotently and never falsely marks published. |
| AC-40 | Conflicting existing tag (wrong SHA) blocks; no forced tag movement or deletion. |
| AC-41 | Partial asset publishing reconciles idempotently; publication only after all expected tags/assets verified. |
| AC-42 | Unchanged components remain in verified release manifest with no new tag/release; new baseline recorded correctly for subsequent releases. |
| AC-43 | Required cross-repo integration/security checks fail -> release blocked although individual pipelines green. |
| AC-44 | Infrastructure retries bounded separately from implementation passes; restart does not reset budget. |
| AC-45 | Same action via UI/CLI obeys identical role, state, policy and audit constraints; browser refresh/reconnect does not duplicate execution. |
| AC-46 | Secrets excluded from prompts, logs, state and handoffs; credentials restricted by role. |
| AC-47 | A second active writer host cannot mutate a workspace without verified handoff/lease; local workers serialize conflicting updates. |
| AC-48 | Spec Kit pinned version, active feature, checklist/analyze and adapter validation pass; unsupported behavior blocks clearly. |
| AC-49 | Release assets include versioned DOCX release notes and transition plan, links/checksums verified; tagged docs immutable. |
| AC-50 | E2E UI flow: new feature, human approvals, successful pipelines -> automatic tags on changed repos only -> publish; subsequent defect release and resume on another machine. |
| AC-51 | Release authorization is distinct from tagging; before authorization no tag occurs even when pipelines green; after authorization no second tag click is needed. |
| AC-52 | UI presents separate backend/frontend architecture recommendations, feasible alternatives, evidence-linked rationale and preselected best-fit defaults; no implementation before human confirmation and architecture approval. |
| AC-53 | User selects a non-default feasible option or approved hybrid; selection/rationale recorded, code layout and tests follow it; no incompatible alternative patterns scaffolded automatically. |
| AC-54 | Distinct test fixtures demonstrate simple CRUD vs complex domain/workflow vs brownfield recommendations differ appropriately; optional CQRS/topology/micro-frontends justified separately, not forced. |
| AC-55 | Changing approved architecture invalidates affected plans/approvals and dependency checks; unchanged defect flow may inherit approved architecture with UI explanation. |
| AC-56 | All generated application database profiles use Oracle; no alternative engine dependencies/config for runtime or database integration verification; engine SQLite remains separate. |
| AC-57 | Oracle migration and integration tests execute against approved isolated Oracle environment; missing Oracle blocks DB-dependent verification/release without fallback. |
| AC-58 | Backend API inventory CSV exact columns and every operation/security verified against OpenAPI and runtime; stale/missing inventory blocks final gate/release. |
| AC-59 | Frontend-exclusive APIs are unversioned URLs, other business APIs versioned; approved contract classification/compatibility and gateway-to-Basic-Auth tests pass. |
| AC-60 | Backend coding review/enforcement confirms concise cohesive APIs, object-based service boundaries, justified interfaces, clean code, correct Criteria API and validation usage. |
| AC-61 | Outbound REST integration uses @HttpExchange/RestClient with explicit virtual-thread strategy and CompletableFuture where justified; timeouts, error handling, tracing, resource controls verified. |
| AC-62 | SLF4J and INFO/DEBUG/WARN/ERROR conventions, redaction, OpenTelemetry and health/readiness checked; secrets absent. |
| AC-63 | Frontend builds with pinned React/TypeScript strict; lint, typecheck, dependency architecture rules, approved tooling and design-token compliance pass. |
| AC-64 | Frontend typed gateway client, authentication boundaries, state/routing and loading/empty/error/validation flows verified; no backend credentials in browser. |
| AC-65 | Frontend behavior, E2E, accessibility, responsive and approved-design checks pass, including real integrated backend/Oracle for persistence-dependent scenarios. |
| AC-66 | Human-facing artifacts and UI text reviewed for concise, humanized, actionable wording and direct access to canonical evidence; no redundant documents or competing standards. |

## 13. Delivery backlog and milestone exit criteria

P0 is a vertical slice with UI driving the engine from the beginning; do not build CLI-only functionality first and defer UI integration until late.

### M0 — Feasibility and contracts
- Verify pinned tool compatibility, programmatic Claude execution, Spec Kit commands and temporary workspace integration, GitLab project/branch/MR/pipeline/tag capability and tier.
- Confirm UI.zip design source; define API/state/gate/artifact/lease/release/architecture-selection schemas and threat model; verify Oracle JDBC/migration/integration test profile and permitted infrastructure.
- Prove Windows/Linux path mapping, local launch and candidate SHA pipeline queries.
- Exit: reviewed compatibility report, agreed technical decisions and executable spikes.

### M1 — Foundational engine + UI skeleton
- Typed state machine, journal, policy, authentication, event stream, queue, idempotency, crash recovery, CLI adapters.
- UI workspace home, iteration wizard, architecture recommendation/selection and Oracle readiness panels, timeline, gate card and live events using real API; simulated jobs for contract tests.
- Exit: UI can start/pause/resume a durable mock flow and reject stale/unauthorized operations.

### M2 — GitLab provisioning/binding + artifact governance
- New/brownfield-safe binding, context files, master/main protection, iteration branches, patch coordinator, manifest, guideline hashes, Spec Kit isolation, indexes and handoff checkpoint.
- UI real provisioning preview, artifact diff and project status.
- Exit: sandbox projects provisioned idempotently, no unauthorized writes, concurrent patches reconciled.

### M3 — Feature flow vertical slice
- Requirements, spec/clarify, architecture recommendations and user choice for backend/frontend, planning/checklist/analyze, controlled initial work packages, Oracle persistence verification, API inventory, frontend coding/architecture quality checks, tests/converge and manual-fix capture, security and final gate.
- UI drives all decisions, captures evidence, opens/monitors changed-repo MRs.
- Exit: one end-to-end feature merged via UI without terminal commands.

### M4 — Coordinated release
- Release change detection, baseline/candidate manifest, docs and MR, required CI matrix, automatic tag after all pipelines green, changed-repo-only tags, protected release assets, partial failure recovery.
- UI release center, all-pipeline status and recovery.
- Exit: release tests AC-32 through AC-43 and AC-49/51 pass in sandbox, including zero tags on failed CI.

### M5 — Safe parallel execution and resilience
- Isolated workers, DAG resource constraints, bounded budgets/retries, section conflicts, evidence binding, leases and fault injection.
- UI work queue, agent cards, recovery and quality screens.
- Exit: concurrency, crash and handoff tests pass.

### M6 — Alternate flows and production hardening
- Defect Fix, Brownfield, manual fix, portability, security and full acceptance; UI settings, responsive/accessibility and mockup compliance.
- Run feature 1.0.0.0 and defect 1.0.0.1 across two machines; exercise changed subset, all-repo changes, failure before tags and partial tag recovery.
- Exit: evidence for all ACs, known limitations, setup/operations guide, approved risk assessment. Do not claim production-ready until validated in target GitLab and operational security environment.

## 14. Instructions to Claude Code implementing this plan

Read the complete plan and existing target repository before modifying it. Treat this document as the implementation contract and immutable controls as mandatory. Begin with M0; surface blocking incompatibilities or missing inputs in Mission Control or bootstrap report. Do not silently downgrade UI-first controls, pipeline checks, tag participation, branch policies, Oracle-only persistence, confirmed architecture choices, mandatory engineering/quality/security requirements, artifact integrity or recovery. Implement one milestone at a time; tests and evidence precede completion. Document commands, setup, exact versions, architectural decisions, observed issues and fixes. Where alternatives are proposed, decide through explicit approval and record the selected profile rather than implementing competing controllers.

The aim is a UI-driven, auditable delivery system, not a collection of prompts or a terminal-driven process disguised by a dashboard. Enforce release-wide CI success and changed-participant-only tagging mechanically.
