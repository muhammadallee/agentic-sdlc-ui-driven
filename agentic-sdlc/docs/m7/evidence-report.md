# M7 — Protect reviewed inputs and release candidates

20–21 December 2026 · feature-agentic/post-m6-hardening · starting commit f1c09c7 · reconciled through 07ea273.

This is a local hardening increment. It does not sign off the production controls. The available implementation contract is v1.0. No later approved plan was located in the checkout. The historical M6 evidence describes an earlier state.

## Concurrent work incorporated on 21 December

- b96c299 includes the nonzero-exit and invalid-output accounting changes, as well as new provider diagnostics and the convergence rule for Spec Kit documents. Keep these together with the worker shutdown fallback and redaction. The tests for the raw provider failure and convergence wording remain in place.
- The new [full-stack run](../m6/evidence/fullstack-run.txt) recorded 17 passes and one skip. The earlier audit did not have this evidence. It demonstrates a specific scaffolded application. See [AUTO-ADR-075 and 076](../decisions/auto-adrs.md) for the owner-provided scaffold and target versions. Commit 42f0cd5 records a real agents screen.
- 07ea273 sets GitLab 16.8 and Oracle 19c as targets and records provisional acceptance of the existing screens. The changed Spending display still needs visual review. No compatibility claim is made for a self-hosted GitLab 16.8 instance or an Oracle 19c runtime.

## Changes an operator will see

- Before a live phase runs or reuses saved output, the engine checks the bytes it will supply against the journal's artifact digests. A missing or edited upstream file blocks the phase. Restore the recorded generation before unblocking. Use Fix at a gate for intentional revisions. The engine does not silently accept changed bytes.
- Release authorization still fixes the candidate set. During tagging, the poller checks required jobs and all candidate heads again, including on resume and immediately before each tag write. A mismatch stops new tags. Keep existing partial tags. Successful completion records refreshed job evidence. Independent GitLab calls cannot provide a distributed transaction.
- A verified role cannot silently disappear from the local merge configuration. Verification checks planned repositories and excludes unplanned context-only checkouts still at their base. A frontend-only iteration no longer requires Oracle solely because planning read that backend.
- The worker adapter rejects a success message followed by an unsuccessful process exit and retains reported charges for invalid structured answers. On Windows it tries to terminate the direct process if tree termination fails. This does not prove that every descendant has stopped.
- Agent admission reserves up to the configured per-call budget before dispatch and caps the request at the remaining amount. Running or interrupted rows hold that reservation in cost_usd. Settled rows record reported spend. The work response separates reserved_usd from spent_usd. Check interrupted attempts against provider records before raising the limit. Reservations can temporarily block siblings. Provider overbilling and unreported costs are still possible.
- Backend verification checks added and modified SQL files for the documented 19c compatibility rules. It flags common DDL forms of IF NOT EXISTS, native BOOLEAN columns and JSON relational duality views. This is a static screen. It does not parse every Oracle construct, execute dynamic SQL or establish migration safety on an actual 19c database.
- Check reports identify commands by repository and position in the configured checks list. Known credential patterns are filtered from the output before taking its tail. The same redactor covers CLI error messages, including provider failures embedded in success records. Keep credentials out of arguments, output and requirements. Pattern matching is not comprehensive secret detection.
- Event replay continues after a full page and respects stream backpressure. An open creation wizard retries an unchanged submission with the same key. Closing or reloading the wizard discards its keys.

## Verification

The initial regression run failed all eight new cases covering G1, G4 and G5 edits after restart, candidate drift, changed job evidence, drift during partial resume, unsuccessful CLI exit and invalid output cost. After the fixes, all 110 cases across live-engine, release-service and claude passed.

The first broad engine run overlapped the changes to reservation reporting and the removal of command arguments. It reported two failures. The interrupted-reservation case passed with the completed implementation. The container assertion now requires a check number and explicitly rejects the old command text. A focused run of budget, verification, merge, live-slice and release-service passed 143 cases.

The original local probes were rerun against the working sources with disposable data.

|Probe|Before|After|
|---|---|---|
|S08|Edited requirements reached specify|No specify call. The decision still identifies the original generation, and continued execution requires restoring that content.|
|S10|1,000 of 1,030 events in five seconds|1,030 of 1,030|
|S21|Exit 7 accepted|Exit 7 rejected, exit 0 accepted|
|S22|Old candidate published after main changed|BLOCKED, no tags|
|S23|Three calls recorded 1.80 against 1.00|One call recorded 0.60|

Before the extra compatibility checks, five incompatible migration fixtures incorrectly passed and provider diagnostics retained a synthetic token. A valid numeric flag, PL/SQL boolean and quoted examples were accepted.

After reconciling the 21 December commits, the full engine run passed 1,179 tests across all 51 files with 7 skipped and zero failures. The skipped cases cover real containers and the real pinned Spec Kit installation. This run includes the provider diagnostic, migration, convergence, release and restart regressions.

The API suite passed 86 tests with the OS credential-store suite excluded. CLI passed 18, UI passed 63. Engine, API and UI TypeScript and ESLint checks passed. Vite production bundling succeeded in memory. Browser E2E was not run.

For local reproduction use the existing dependencies and a short disposable TEMP path on Windows. Run from each package directory with Node 22.23.3 and Vitest 5.1.2. Keep AGENTIC_TEST_CONTAINER_RUNTIME unset. For engine, exclude the real Spec Kit cases. For API, exclude the real OS keyring cases.

```powershell
# engine
rtk proxy node node_modules/vitest/vitest.mjs run --no-cache --configLoader native --maxWorkers=4 --testTimeout=60000 -t '^(?!.*against the real pinned Spec Kit).*'
# api
rtk proxy node node_modules/vitest/vitest.mjs run --no-cache --configLoader native --maxWorkers=3 --testTimeout=60000 --exclude test/credentials.test.ts
# cli and ui, each from its package folder
rtk proxy node node_modules/vitest/vitest.mjs run --no-cache --configLoader native --maxWorkers=3 --testTimeout=60000
```

## Follow-up verification · release documents

Two tests reproduced acceptance of an unrelated path inside a documentation merge request and automatic trust in a merge made after cancellation. The service now requires reported commits and paths, checks old and new paths against the generated list and records verified_docs after content and drift checks. The fixture now distinguishes regenerated notes by release branch because reauthorization changes the release ID even for the same version.

The following focused engine run passed 227 tests in nine suites. It overlaps the earlier broad run, which predates this follow-up. The separate API rerun passed 86 tests with the credential suite excluded. Engine type checking and ESLint passed.

```powershell
# from agentic-sdlc/engine
rtk proxy node node_modules/vitest/vitest.mjs run --configLoader native --no-cache --maxWorkers=3 --testTimeout=60000 test/release-service.test.ts test/release-two-machines.test.ts test/gitlab-release-client.test.ts test/engine-releases.test.ts test/release-execute.test.ts test/gitlab.test.ts test/release-scope.test.ts test/release-evidence.test.ts test/release-docs.test.ts
```

The path check covers the net diff returned by the GitLab comparison. It cannot detect omitted paths in a truncated response or changes reverted within the range. Tests used a local GitLab fixture. Exact merge request identity and provider completeness remain open.

## Resume here

Keep M7 in progress until the deployment-specific release controls are proven. The next review should bind exact MR identities and complete per-repository diffs, enforce shared publication ownership, and remove unsafe protection replacement. Then address handoff and manual-fix provenance, mandatory isolation, Oracle onboarding and generated acceptance evidence. A local hash check does not provide signed handoff provenance or automatic selective reapproval. Polling cannot prevent a head change after the last remote read. Retry keys do not cover page reload. No real model, GitLab project, container, credentials or Oracle instance was used for this verification.
