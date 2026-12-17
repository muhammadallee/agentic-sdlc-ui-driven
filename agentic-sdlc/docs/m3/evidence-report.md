# M3 evidence report

**Date:** 2026-12-17 · **Branch:** `feature-agentic/m3-feature-slice` · **Machine:** Windows 10, Node 22.23.3

## Summary

A feature iteration can run live: Claude writes the documents through Spec Kit, writes the code in an isolated branch, the engine verifies it, and after G5 the branch is pushed and a merge request opened. It is built, tested, and reachable from Mission Control. It is **not yet dependable**:

- **A clean, correct, unattended run from intake to completion with the real model has not been observed on the final code.** Every phase has run against real Claude Code and Spec Kit 1.5.1. One run reached COMPLETED, but that run exposed a false pass in verification (fixed since) and does not count. See [Runs against the real model](#runs-against-the-real-model).
- **Nothing has been run against a real GitLab.** Push, merge request and pipeline checks are proven with real git and an in-memory GitLab API.
- **Backend work cannot complete.** Verification of backend code requires a ready Oracle environment, and nothing marks one ready yet. Live mode is frontend-only today.

| Exit criterion | Status |
|---|---|
| Feature slice from requirements to merge request | Met with a scripted model and fake GitLab (`engine/test/live-slice.test.ts`); partial with the real model |
| At most three unattended implementation passes, then a person | Met |
| Manual fix is captured and re-verified | Met, including with a real `git push` by a person |
| Nothing is published before G5 | Met |

## How to try it

1. `node scripts/launch.mjs --live` (off by default; optional `--live-model`, `--live-budget` in USD per call, `--live-timeout-minutes`).
2. Create a workspace and bind its GitLab projects (see the M2 report for the token).
3. Write `runtime/mission-control/config/workspaces/<workspace id>.json`:
   ```json
   { "repositories": { "frontend": { "remote": "https://gitlab.example.com/group/web.git", "base": "main", "checks": [["npm", "test"]] } } }
   ```
   `checks` are the commands that decide whether the code is good. They run on your machine, against code the agent wrote; read the first item under [Not done, or not proven](#not-done-or-not-proven) first.
4. New iteration, choose **Live**.

## Acceptance criteria touched

| AC | Status after M3 | Evidence |
|---|---|---|
| AC-05, AC-18 Agents write only what they were given | Met for Spec Kit steps and work packages: all of a package is committed or none of it | `speckit.test.ts`, `implementation.test.ts` what is refused |
| AC-08 Guidelines reach the model | Met | `live-runner.test.ts` |
| AC-11 Human clarification and architecture selection | Met in live runs | `live-slice.test.ts`, `live-runner.test.ts` |
| AC-12, AC-13 Bounded passes, manual fix | Met | `verification.test.ts`, `live-slice.test.ts` after three failed passes, E2E `live.spec.ts` |
| AC-14 Spec Kit output through the coordinator | Extended to plan's `quickstart.md` and `contracts/` | `speckit.test.ts` |
| AC-19 ADRs with required sections | Met | `live-runner.test.ts` architecture |
| AC-27, AC-28 Retry without duplicate effects | Met for phase results, package commits and merge request creation | `phase-runner` tests, `implementation.test.ts` retries, `merge.test.ts` |
| AC-46 Secrets excluded | Extended: checks run with a scrubbed environment, committed credentials fail verification, the push token is never in argv or git config | `verification.test.ts`, `merge.test.ts` |
| AC-56 Oracle-only persistence | Static check of build files for other databases | `verification.test.ts` static rules |
| AC-57 No backend verification without Oracle | Met (and is why backend work blocks) | `verification.test.ts` Oracle |

## Verification

Fresh run on the final code, [full output](evidence/verification-run.txt):

| Check | Result |
|---|---|
| Frozen install, lint, typecheck (4 packages) | pass |
| Engine tests | 648 / 648 |
| API tests | 51 / 51 |
| CLI tests | 11 / 11 |
| UI unit and component tests | 20 / 20 |
| End-to-end, real Chrome, real service | 9 / 9 (M3's one uses a scripted phase runner) |
| Accessibility (axe, WCAG 2 A and AA) | no violations on the live choice, manual fix and waiting-for-merge screens, plus earlier screens |
| JSON Schema drift | none |
| Launcher check | pass |

## Runs against the real model

`node scripts/smoke-slice.mjs <empty-dir>`: the real engine, Claude Code 2.1.351 on haiku, Spec Kit 1.5.1, a throwaway local repository and the fake GitLab. The task is a three-line TypeScript function. The script approves every gate and accepts every recommended answer. The task wording and the code changed between runs, so this is a debugging log and not a success rate.

| Run | Ended | Why | What was done | Cost |
|---|---|---|---|---|
| 1 | Blocked at planning | Spec Kit `plan` writes `contracts/`, which the adapter refused | Fixed, with tests | $0.10 |
| 2 | Manual fix | No code was written (cause found in run 3); clarify had also reopened a decision the requirements made | Clarify is shown the requirements | $0.13 |
| 3 | Manual fix | The planner wrote "do not start until a reviewer confirms" into the work packages; six empty commits | Planner told nobody is asked after G4; an empty implementation blocks | $0.14 |
| 4 | Blocked at planning | Correct: the task said JavaScript, the guidelines say TypeScript. But it was retried three times first | Critical findings block at once; task changed to TypeScript | $0.15 |
| 5 | Completed, **falsely** | Converge found a required test missing, then passed identical code because the gap was already listed | Converge returns what is still missing; unchanged code cannot pass | $0.15 |
| 6 | Blocked at planning | Correct: the task did not say whether to escape `<` | Task states the decision | $0.09 |
| 7 | Manual fix | Converge listed "run node and record exit 0" as missing work | Converge told the checks already ran | $0.11 |
| 8 | Blocked at planning | Correct: the task wording forbade Spec Kit's own planning files | Task reworded | $0.09 |
| 9 | Manual fix | Converge listed two "owner should confirm" notes as missing work | **Open** | $0.11 |

Total: $1.07.

## Screens

| Screen | Screenshot | Design source |
|---|---|---|
| Choosing a live run | [01](evidence/screens/01-choose-live.png) | **Derived**, no design asset |
| Manual fix | [02](evidence/screens/02-manual-fix.png) | **Derived**, no design asset |
| Waiting for the merge | [03](evidence/screens/03-waiting-for-merge.png) | **Derived**, no design asset |

## Not done, or not proven

- **Checks execute agent-written code on the host.** The environment is scrubbed of credentials and the working directory is throwaway, but there is no sandbox: that code runs as your user, with your filesystem and network. Do not point live mode at anything on a machine where that is unacceptable.
- **Converge is too eager.** It counts open owner confirmations as missing work (run 9), so a good implementation can land in manual fix. This is the next thing standing between M3 and a clean real run.
- **A critical analysis finding cannot be answered in the UI.** The person can retry planning or cancel; there is no box to type the decision into.
- **Real GitLab**, as in M2.
- **Backend work**, until Oracle readiness can become READY and verification is given test credentials by reference.
- **API inventory** (AC-58) is not built.
- **Work packages run one after another.** Parallel execution is M5.
- **Context files, iteration index and checkpoints** from M2 are still not written by the live flow (AC-04, AC-16, AC-17).
- **Repositories and checks are configured by editing a JSON file.** There is no settings screen.
- **Linux:** no run yet. Needs Docker.
- **Review:** self-review by the agent that wrote the code. No independent reviewer has looked at this branch.
