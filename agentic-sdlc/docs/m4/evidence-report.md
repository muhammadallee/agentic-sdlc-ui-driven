# M4 evidence report

**Date:** 2026-12-17 · **Branch:** `feature-agentic/m4-coordinated-release` · **Machine:** Windows 10, Node 22.23.3

## Summary

A person reviews the next release in Mission Control and authorizes it once. The engine then opens a merge request with the release notes and transition plan, waits for the required pipeline jobs on the exact commits, tags only the repositories that changed, and publishes.

**Everything here is proven against an in-memory GitLab API. Nothing has run against a real GitLab.** The exit criterion in the plan says "pass in sandbox", so M4 is built and tested but its exit is **blocked** until a sandbox token exists.

| Exit criterion | Status |
|---|---|
| AC-32 to AC-43, AC-49, AC-51 pass | Pass against the fake GitLab |
| Zero tags on failed CI | Pass against the fake GitLab, unit and browser test |
| The same, in a GitLab sandbox | **Blocked**: no sandbox group or token has been provided |

## How to try it

1. Bind the workspace's GitLab projects (M2 report).
2. Store the release token, which is separate from the provisioning token: `node scripts/gitlab-token.mjs https://gitlab.example.com --release`
3. Write `runtime/mission-control/config/releases/<workspace id>.json`, naming the jobs that must pass:
   ```json
   { "jobs": { "frontend": ["test"], "backend": ["test"], "orchestration": ["integration", "security"] } }
   ```
4. Open **Releases** in Mission Control.

## Acceptance criteria

| AC | Evidence |
|---|---|
| AC-07 First version 1.0.0.0, then the next build | `release-scope.test.ts`, `release-service.test.ts` |
| AC-32, AC-33 Same tag on every changed repository, none on unchanged ones | `release-service.test.ts` tagging and publishing |
| AC-34 No artificial release | `release-service.test.ts`, including when only a canceled release's documents were merged |
| AC-35 No tag unless every required pipeline passed | `release-evidence.test.ts`, `release-service.test.ts` the pipeline gate |
| AC-36, AC-51 Authorize once, tag automatically | `release-service.test.ts`, E2E `release.spec.ts` |
| AC-37 Documents through an MR first | `release-service.test.ts` documents first |
| AC-38 Drift and out-of-scope commits block | `release-service.test.ts` |
| AC-39, AC-41 Partial tag and partial publish recover | `release-execute.test.ts`, `release-service.test.ts` |
| AC-40 A conflicting tag blocks and is never moved | `release-execute.test.ts`, `release-service.test.ts` |
| AC-42 Manifest and next baselines | `release-service.test.ts` |
| AC-43 A failing cross-repository check blocks | `release-service.test.ts`, E2E `release.spec.ts` |
| AC-49 DOCX assets with checksums | `release-docs.test.ts`, `release-service.test.ts` |

Screens: [review](evidence/screens/01-review-release.png), [held by a security check](evidence/screens/02-blocked-by-security-check.png), [published](evidence/screens/03-published.png).

## Verification

Fresh run on the final code, [full output](evidence/verification-run.txt):

| Check | Result |
|---|---|
| Frozen install, lint, typecheck (4 packages) | pass |
| Engine tests | 808 / 808 |
| API tests | 64 / 64 |
| CLI tests | 11 / 11 |
| UI unit and component tests | 20 / 20 |
| End-to-end, real Chrome, real service | 10 / 10 |
| Accessibility (axe, WCAG 2 A and AA) | no violations on the review, blocked and published release screens, plus earlier screens |
| JSON Schema drift, launcher check | none, pass |

## Problems found while building it, and fixed

- The release profile was first read live, so editing the file after authorization could have turned a failing mandatory job into an optional one. It is now frozen at authorization.
- A resume after a partial tag did not look at CI again. It does now, before every tagging run.
- A failed pipeline was reported without saying which job failed.
- Canceling a release and authorizing again blocked forever, because the new release found the old one's documents branch. Each release now has its own branch.

## Not done, or not proven

- **No real GitLab.** API shapes follow the REST v4 documentation and the fake. Squash and fast-forward merge settings in particular are untested.
- **Required MR pipelines before merge are not checked.** The gate judges the post-merge `push` pipeline on `main`.
- **The `v*` protected-tag rule is not verified before tagging.** Provisioning sets it up; the release does not re-check it.
- **The cross-repository check is a job name.** It blocks when that job fails, but nothing generates or verifies CI that actually assembles the candidate set.
- **All completed, unreleased iterations go into the next release.** A person cannot pick a subset.
- **Iteration approvals are not re-validated at release time** beyond the iteration being COMPLETED and the commits belonging to its merge requests.
- **Parts of the release documents say "Not provided"**: migrations, API inventory, deployment order, configuration, handover.
- **Tag-triggered deployment jobs are not monitored.**
- **Release mutations check the revision but do not replay by idempotency key.** A repeated request gets a 409 instead of the original response.
- Review was by the author. No independent reviewer has read this branch.
