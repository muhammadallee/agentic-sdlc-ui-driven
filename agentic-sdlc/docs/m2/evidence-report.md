# M2 evidence report

**Date:** 2026-12-17 · **Branch:** `feature-agentic/m2-gitlab-governance` · **Machine:** Windows 10, Node 22.23.3

## Summary

Everything in M2 that can be built and proven on this machine is done. **One part of the exit criterion is not met: nothing has been run against a real GitLab**, because no access token or sandbox group has been provided. Provisioning is tested against an in-memory fake of the GitLab API, which proves our logic and does not prove our assumptions about GitLab.

| Exit criterion (plan §13) | Status |
|---|---|
| Sandbox projects provisioned idempotently | **Blocked.** Passes against the fake GitLab; not run against a real one |
| No unauthorized writes | Met for the coordinator, the Spec Kit adapter and provisioning |
| Concurrent patches reconciled | Met |

## What it takes to close the blocked item

1. Create a group on gitlab.com that can be thrown away, and a personal access token with the `api` scope.
2. Store the token (input is hidden): `node scripts/gitlab-token.mjs https://gitlab.com`
3. In Mission Control, open **Home → GitLab → Set up GitLab**, enter the group, and press **Preview**, then **Confirm and create**.
4. Press **Preview** again. Every line should read "Already in place".

## Acceptance criteria touched

| AC | Status after M2 | Evidence |
|---|---|---|
| AC-02 Create or bind, idempotent, no creation on ambiguous lookup | Met against the fake server | `engine/test/gitlab.test.ts` preview, apply |
| AC-03 master → main, protection, existing history preserved | Met against the fake server and, for the anchor commit, real git. That GitLab rejects a direct push is unproven | `the empty master commit`, `binding an existing project` |
| AC-04 CLAUDE.md and AGENTS.md | Generation and no-overwrite planning met. Committing them to real repositories is M3 | `engine/test/portable.test.ts` |
| AC-08 Stage and global guidelines | Loading and folder selection met. Feeding them to a model is M3 | `engine/test/guidelines.test.ts` loading |
| AC-09 Guideline hashes, invalidated approvals | Met, through the UI | `guidelines.test.ts` approvals, E2E `editing a guideline after approval` |
| AC-14 Spec Kit path mapping, no direct canonical writes | Met at adapter level, including init with the real pinned 1.5.1 | `engine/test/speckit.test.ts` |
| AC-15 Concurrent patches to one section | Met | `engine/test/coordinator.test.ts` |
| AC-16 Checkpoints with reachable commits | Partial: the checkpoint and its portability check. Writing one per real phase is M3 | `portable.test.ts` checkpoint |
| AC-17 Iteration index | Partial: deterministic `INDEX.md` and `index.jsonl` rendering. MR and release columns come with M3, M4 | `portable.test.ts` index |
| AC-27 Crash recovery | Extended to coordinator commits | `coordinator.test.ts` durability |
| AC-28 Interrupted provisioning reconciles | Met against the fake server, including replies lost after the server acted | `gitlab.test.ts` interruptions |
| AC-29 Section-scoped changes and approvals | Met | `coordinator.test.ts` |
| AC-46 Secrets excluded | Extended: token stays in the OS credential store, is sent only to the configured origin, and is absent from errors | `api/test/credentials.test.ts`, `workspace-gitlab.test.ts`, `gitlab.test.ts` |
| AC-48 Pinned Spec Kit, unsupported version blocks | Met | `speckit.test.ts` pinned version |

## Verification

Fresh run, [full output](evidence/verification-run.txt):

| Check | Result |
|---|---|
| Frozen install, lint, typecheck (4 packages) | pass |
| Engine tests | 445 / 445 |
| API tests (includes a real Windows Credential Manager round-trip) | 45 / 45 |
| CLI tests | 11 / 11 |
| UI unit and component tests | 20 / 20 |
| End-to-end, real Chrome, real service | 8 / 8 (M2's four use the fake GitLab) |
| Accessibility (axe, WCAG 2 A and AA) | no violations on re-approval, document diff, provisioning preview, plus M1's screens |
| JSON Schema drift | none |

## Screens

| Screen | Screenshot | Design source |
|---|---|---|
| Re-approval after a guideline change | [01](evidence/screens/01-reapproval.png) | **Derived**, no design asset |
| Document versions with diff | [02](evidence/screens/02-artifact-diff.png) | **Derived**, no design asset |
| GitLab provisioning preview | [03](evidence/screens/03-provisioning-preview.png) | **Derived**, no design asset |
| Projects bound | [04](evidence/screens/04-projects-bound.png) | **Derived**, no design asset |

## Issues found in self-review and fixed

| Issue | Fix |
|---|---|
| After provisioning failed halfway, the UI would have shown the workspace as bound and hidden the form, making the retry unreachable | Completion is recorded separately from ids; the UI offers **Finish setting up GitLab** |
| A project created by Mission Control was recognised by its description, so editing the description in GitLab would have locked the workspace out of it | Created project ids are recorded |
| A guideline folder missing when a gate was about to open would have made the scheduler fail and retry forever | The iteration goes to BLOCKED and names the folder |

Each has a regression test that was seen failing first.

## Not done, or not proven

- **Real GitLab**, as above. In particular: branch protection on the Free tier, and the exact self-hosted version you will use.
- **The flow is still simulated.** The coordinator, Spec Kit adapter, context files, index and checkpoint are tested components; M3 connects them to real phases.
- **Iteration branch creation** is implemented and tested (`ensureIterationBranch`) but nothing calls it until M3.
- **Preflight of subscription tier and runner availability** is not implemented. It needs a real instance to be designed against, and belongs with closing the blocked item.
- **One active writer host across machines** (plan §3.2, fenced lease) is M5.
- **Linux:** no run yet. Needs Docker.
- **Review:** self-review by the agent that wrote the code. No independent reviewer has looked at this branch.
