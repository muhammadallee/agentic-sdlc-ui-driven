# Acceptance criteria: where each one stands

As of 18 December 2026, branch `feature-agentic/post-m6-hardening`. Full test output: [evidence/verification-run.txt](evidence/verification-run.txt).

| Status | Meaning | Count |
|---|---|---:|
| **Proven** | An automated test on this PC shows it, and nothing external is needed for that to mean something | 19 |
| **Real run** | Done once against the real gitlab.com sandbox, or recorded from real Claude, by a script that played the person, not through the UI. The in-memory test also passes. Not repeated automatically. [Evidence](evidence/real-gitlab.md) | 15 |
| **Stand-in** | The automated test passes against the in-memory GitLab, scripted agents or simulated phases. **Never run against the real service** | 10 |
| **Partly** | Some of it is done. The gap is named | 22 |
| **Blocked** | Needs something this PC did not have | 0 |
| **Not built** | No implementation, or an implementation nothing uses |0 |

Paths below are in `agentic-sdlc/`. `e/` is `engine/test/`, `u/` is `ui/e2e/`.

## Mission Control, GitLab and artifacts

| AC | Short form | Status | Evidence, or what is missing |
|---|---|---|---|
| 01 | UI bootstrap, schemas, authenticated API | Proven | `scripts/launch.mjs --check`, `u/mission-control.spec.ts`, `pnpm schemas:check` |
| 02 | Create/bind GitLab group and projects | Real run | `e/gitlab.test.ts`, `u/governance.spec.ts`. Real: both projects and the subgroup created; a repeat preview found nothing to do. A lookup without permission was not tried |
| 03 | master → main → branch, protections | Real run | `e/gitlab.test.ts`. A real GitLab has never rejected a push for us. Real: GitLab itself refused direct pushes to `main` and `master` and a force push |
| 04 | `CLAUDE.md` and `AGENTS.md` in app repos | Real run | `e/context-delivery.test.ts`, `e/live-slice.test.ts`. Added on the iteration branch of each changed repository that lacks them, so they arrive in the merge request. Existing files are not touched. Real: both files arrived through the merge request and are on `main` |
| 05 | Workers write only assigned paths | Proven | `e/implementation.test.ts`, `e/parallel-packages.test.ts`, against real git |
| 06 | MRs only for changed projects | Real run | `e/merge.test.ts`, `e/live-slice.test.ts`. Real: a merge request in the changed project only; none in orchestration |
| 07 | Version proposal, docs through an MR first | Real run | `e/release-service.test.ts`, `e/release-scope.test.ts`. Real: `1.0.0.0` proposed; the documents merge request was merged before any tag |
| 08 | Stage guidelines loaded | Proven | `e/guidelines.test.ts`, `e/brownfield-flow.test.ts` |
| 09 | Guideline hashes and overrides | Proven | `e/guidelines.test.ts`, `u/governance.spec.ts` |
| 10 | Feature, Defect Fix, Brownfield from the UI | Real run | `u/flows.spec.ts` (simulated), `u/live.spec.ts` (scripted agents). Real: a Defect Fix (I-0005, I-0007) and a Brownfield (I-0006) ran with real Claude on gitlab.com to merged merge requests and COMPLETED ([evidence](evidence/real-gitlab.md)). A script played the person; they were not driven from the UI |
| 11 | Approve / Fix / Skip rules | Proven | `e/engine.test.ts`, `e/policy.test.ts` |
| 12 | Changed artifact or SHA invalidates approval | Proven | `e/guidelines.test.ts`, `e/merge.test.ts`, `e/live-engine.test.ts` |
| 13 | Stop after 3 passes, capture a manual fix | Partly | `e/live-engine.test.ts`, `e/live-slice.test.ts`, `e/manual-fix.test.ts`. Fixing by hand in GitLab's editor was checked on the real sandbox on a throwaway branch (publish, a commit made in GitLab noticed, brought in, a changed remote refused). No test captures one manual fix across **both** app repositories, and a real backend iteration (I-0009) did reach it against GitLab and was fixed twice by hand in GitLab's editor, the second fix captured and verified ([run](evidence/real-gitlab.md#the-backend-iteration-completes-and-a-three-repository-release-19-december-2026)). Still not shown across **both** repositories |
| 14 | Spec Kit paths map to canonical identities | Proven | `e/speckit.test.ts`; pinned Spec Kit run for real in M0 and M3 |
| 15 | Duplicate, stale and conflicting patches | Proven | `e/coordinator.test.ts`, `e/coordinator-concurrency.test.ts` |
| 16 | Every phase checkpoints remote-reachable commits | Partly | Hashes, evidence and budgets are checkpointed. Code reaches a remote only at merge or handoff |
| 17 | UI index of phases, decisions, MRs, releases | Partly | Phases, decisions and releases are shown. There is no single index screen with MR and pipeline state for all iterations |

## Flow control, recovery and security

| AC | Short form | Status | Evidence, or what is missing |
|---|---|---|---|
| 18 | Isolated concurrent work packages | Proven | `e/parallel-packages.test.ts`, against real git with scripted agents |
| 19 | ADRs have six sections | Proven | `e/live-runner.test.ts` |
| 20 | All ACs trace to evidence before final approval | Partly | `e/acceptance-matrix.test.ts` runs in the normal suite: every criterion has exactly one row, statuses are from a fixed set, the summary counts match, and every Proven, Real run or Stand-in row cites a file that exists. It cannot tell whether a test really proves a criterion, and G5 of an iteration does not read this table |
| 21 | Engineering and security controls verified | Partly | HTTPS-only GitLab, loopback-only API, OS credential store. No TLS or security checks of generated applications |
| 22 | Clarify questions in the UI | Stand-in | `e/live-runner.test.ts`, `u/mission-control.spec.ts`; real Claude in the M3 smoke runs |
| 23 | Converge cannot falsely converge | Proven | `e/verification.test.ts`: unchanged code cannot pass, failed checks are not shown to an agent |
| 24 | Import and resume on fresh Windows **and Linux** | Proven | `u/recovery.spec.ts` with the second service on a fresh Ubuntu 24.04 (WSL2 on the same PC): started on Windows, handed off through git, imported and resumed on Linux. [Run and limits](evidence/linux-run.txt) |
| 25 | UI matches the approved design | Partly | Built from the UI.zip tokens. Screens with no mockup were derived. The owner approved the screens in the review project "for now" on 21 December 2026 (AUTO-ADR-076); a later change to a screen is not covered |
| 26 | Human Fix overrides stage guidance, not policy | Proven | `e/guidelines.test.ts` |
| 27 | Crash recovery | Proven | `e/crash.test.ts`, `e/crash-parallel.test.ts` (real `SIGKILL`) |
| 28 | Interrupted GitLab operations reconcile | Stand-in | `e/gitlab.test.ts`, `e/release-execute.test.ts` (dropped replies, 500s) |
| 29 | Concurrent iterations and shared artifacts | Proven | `e/concurrent-iterations.test.ts`, `e/coordinator-concurrency.test.ts` |
| 30 | Untrusted repositories cannot override policy | Partly | Instructions and agent configuration: done, `e/untrusted-repositories.test.ts` and [a run on the real CLI](evidence/real-claude-untrusted-files.json). Build and test commands can run in a container with no network and only the checkout mounted ([run](evidence/container-checks.txt)). **That is opt-in per repository; without it they execute on this PC as you** |
| 31 | Code changed after approval, stale UI | Proven | `e/merge.test.ts`, `u/mission-control.spec.ts` |

## Releases

All of these pass against the in-memory GitLab. None has run against a real one.

| AC | Short form | Status | Evidence |
|---|---|---|---|
| 32 | All three changed → three tags | Stand-in | `e/release-service.test.ts`, `e/release-two-machines.test.ts` |
| 33 | Only the changed subset is tagged | Real run | `e/release-scope.test.ts`, `e/release-two-machines.test.ts`. Real: frontend and orchestration tagged and nothing else. The workspace has no backend, so "backend stays pinned" is still the stand-in |
| 34 | No change → no release | Stand-in | `e/release-service.test.ts` |
| 35 | Any required pipeline not green → no tags | Real run | `e/release-service.test.ts`, `e/release-evidence.test.ts`. Real: with a failing pipeline on `main` the release stopped at WAITING_PIPELINES, naming the failing job (`test`), and no tag was created ([evidence](evidence/real-gitlab.md)). A red `main` is not reported when the release is proposed or authorized, only at this gate |
| 36 | Last green pipeline → tags with no click | Real run | `e/release-service.test.ts`, `u/release.spec.ts`. Real: tags appeared after the last pipeline passed, with no click |
| 37 | Docs MR merged before tagging | Real run | `e/release-service.test.ts`. Real: documents merge request !2 merged, after its pipeline, before tagging |
| 38 | Drift or unapproved commit blocks | Real run | `e/release-service.test.ts`. Real: the preview refused four commits that no iteration produced until they were accepted by name. A release prepared for one commit was blocked when `main` moved before tagging: "main is at …, but this release was prepared for …" |
| 39 | Failure after first tag → `PARTIAL_TAG` | Stand-in | `e/release-service.test.ts`, `e/release-two-machines.test.ts` |
| 40 | Conflicting tag blocks | Real run | `e/release-execute.test.ts`, `e/release-service.test.ts`. Real: a tag of the proposed name made by hand at an older commit blocked the release at TAGGING with nothing created in the other project, and the hand-made tag was left where it was. The preview now reports such a tag up front, which the real run did not exercise |
| 41 | Partial publish reconciles | Stand-in | `e/release-execute.test.ts`, `e/release-service.test.ts` |
| 42 | Manifest, and the next release's baseline | Real run | `e/release-service.test.ts`, `e/release-two-machines.test.ts` (baseline read from GitLab by another computer). Real: release `1.0.0.1` took its baseline from the `v1.0.0.0` tag on gitlab.com, listed the three iterations merged since, and published ([evidence](evidence/real-gitlab.md)) |
| 43 | Cross-repo security check fails → blocked | Stand-in | `e/release-service.test.ts`, `u/release.spec.ts` |

## Limits, portability and the end-to-end run

| AC | Short form | Status | Evidence, or what is missing |
|---|---|---|---|
| 44 | Retries bounded separately from passes | Proven | `e/budgets-and-retries.test.ts` |
| 45 | UI and CLI obey the same rules | Proven | `cli/test/dc.test.ts`, `api/test/` |
| 46 | Secrets kept out of prompts, logs, state, handoffs | Partly | Tokens, credentialed remotes and handoff files are covered. Nothing scans requirement text or agent output for a secret a person pasted in |
| 47 | One writing computer per workspace | Partly | `e/portable.test.ts`, `e/handoff.test.ts` against a local git remote. Releases do not take the lease |
| 48 | Spec Kit pinned, checklist, analyze, adapter checks | Stand-in | `e/live-runner.test.ts`, `e/speckit.test.ts`. Planning runs `checklist` and shows it at G4; seen working with real Claude ([runs](evidence/real-claude-post-m6.json)) |
| 49 | DOCX notes and transition plan, with checksums | Real run | `e/release-docs.test.ts`, `e/release-service.test.ts`. The API inventory section says "Not provided". Real: both documents uploaded; SHA-256 of the downloaded files matches the manifest. The content was not reviewed |
| 50 | Feature release, then defect release, on another machine | Partly | Each part is tested: `u/release.spec.ts`, `e/release-two-machines.test.ts` (two journals, one PC), `u/recovery.spec.ts`. Real: a three-repository release 1.0.0.2 with a partial tag recovered by resuming. Not run as one flow on two physical machines |
| 51 | Authorization is separate from tagging | Stand-in | `e/release-service.test.ts` |

## Architecture and generated applications

| AC | Short form | Status | Evidence, or what is missing |
|---|---|---|---|
| 52 | Recommendations shown, human confirms | Stand-in | `e/engine.test.ts`, `u/mission-control.spec.ts` |
| 53 | Non-default choice recorded **and followed** | Partly | The choice and rationale are recorded and given to the agents. Nothing checks that the code follows it |
| 54 | Fixtures show recommendations differ by case | Real run | `e/architecture-cases.test.ts` over [recorded output](../../engine/test/fixtures/architecture-cases.json) of the live phase with real Claude: a simple CRUD case gets layered, a modular monolith and no optional patterns; a loan workflow gets hexagonal with CQRS and a transactional outbox; a brownfield change keeps the baseline. The patterns are not justified one by one: the assessment has one rationale each for backend, topology and frontend |
| 55 | Architecture change invalidates; defect fix inherits | Proven | `e/defect-flow.test.ts`, `u/flows.spec.ts` |
| 56 | Generated apps use Oracle only | Partly | Selection rejects other databases, and verification fails a change that adds one (`e/verification.test.ts`, AC-56 cases). A Brownfield app on another database needs a named migration plan, which nothing checks |
| 57 | Migrations and tests against real Oracle | Partly | A reference Spring Boot 4 app migrates and passes its JPA tests against Oracle Database Free on JDK 21 and 25 ([run](../m0/evidence/s4-oracle.json)). A backend written by an iteration (I-0008, real Claude, sandbox) was built and tested against real Oracle Free: the migration tests passed (3 and 2 tests) and the API tests ran and failed on 16 of 20 ([run](evidence/real-gitlab.md#a-backend-iteration-against-oracle-free)). I-0008 did not complete. A later iteration, I-0009, did: its build with the Oracle integration tests passed, it was merged and its pipeline succeeded ([run](evidence/real-gitlab.md#the-backend-iteration-completes-and-a-three-repository-release-19-december-2026)). That is one backend, one run, with two manual fixes |
| 58 | API inventory CSV, verified | Partly | `e/conformance.test.ts`, `e/verification.test.ts`. Verification compares the controller routes with `artifacts/product/api/api-inventory.csv` (exact header `s.no,api,security`, sorted rows, sequential serial numbers, Basic Auth) and with the OpenAPI contract, and a missing or stale inventory fails it. Routes are found by reading annotations, not by running the application, and a release does not re-check the inventory. Never run on a real generated backend |
| 59 | Versioned and unversioned API rules | Partly | `e/conformance.test.ts`. Each OpenAPI operation needs an `x-audience`; frontend-exclusive URLs must be unversioned and the rest `/api/v<n>/...`; Spring Security must use `httpBasic`. The gateway-to-backend call is not tested end to end. Never run on a real generated backend |
| 60 | Backend coding rules enforced | Partly | `e/conformance.test.ts`. Rules found by reading text: field injection, an unvalidated `@RequestBody`, queries built by joining strings, an empty `catch`. Whether APIs are concise or interfaces justified is for the reviewer |
| 61 | Outbound REST conventions verified | Partly | `e/conformance.test.ts`. `RestTemplate` and raw connections are rejected, a `RestClient` needs timeouts, and the virtual-thread setting must be explicit. Tracing and error handling on the client are not checked |
| 62 | Logging, OpenTelemetry, health verified | Partly | `e/conformance.test.ts`. No `System.out`, `printStackTrace` or non-SLF4J logging, no secret in log arguments, and the build must include the actuator and OpenTelemetry or micrometer-tracing. Log levels and redaction are not checked, and the health endpoints are not called |
| 63 | Generated frontend: strict TS, lint, architecture rules | Partly | `e/conformance.test.ts`. Strict TypeScript, exact react and typescript versions, `lint` and `typecheck` scripts, a dependency rule in ESLint or dependency-cruiser, and no colour literals outside token files. The owner's own check commands still run as before. Never run on a real generated frontend |
| 64 | Generated frontend: gateway client, auth boundaries | Partly | `e/conformance.test.ts`. Network calls only in `src/api/`, no Basic header or encoded user:password, no credential in browser storage, no secret in a `VITE_` variable. Loading, empty, error and validation flows are not checked |
| 65 | Generated app: E2E, a11y, responsive, with real backend and Oracle | Partly | A frontend iteration (I-0011, real Claude) was verified by the engine with 17 Playwright tests, desktop and phone, axe at WCAG 2 A and AA, against the delivered backend running on Oracle Free ([run](evidence/real-gitlab.md#a-frontend-iteration-verified-against-the-real-backend-and-oracle-21-december-2026), [output](evidence/fullstack-run.txt)). That scaffold and the check script were made by a person. Since then the engine can start a frontend itself from a reviewed template, with real npm writing only the lockfile, and an agent can ask for a library the same way (AUTO-ADR-077, `e/scaffold.test.ts`, `e/dependency-requests.test.ts`; the npm step was run for real, a whole iteration from an empty repository has not); there is no comparison with the approved design beyond the engine's token rules. (Mission Control's own screens pass axe and a 390 px pass: `u/settings.spec.ts`) |
| 66 | Text reviewed for clear, humane wording | Partly | Written that way and guided that way. No review was recorded |
