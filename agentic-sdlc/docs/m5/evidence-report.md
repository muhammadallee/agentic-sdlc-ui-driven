# M5 evidence report: safe parallel execution and resilience

Date: 2026-12-17 · Branch: `feature-agentic/m5-parallel-resilience` · Verified at commit `7f0dae2` on Windows 10, Node 22.23.3

## Summary

Several iterations can now work at the same time, independent work packages of one iteration run side by side, agents stop at a spending limit until a person raises it, and an iteration can be exported from one Mission Control and finished on another.

Read this with three limits in mind. No real Claude agents were run in parallel: the scheduling, the kill and the spending limit are proven with scripted agents against real git. "Two computers" means two separate services with separate data directories on one Windows PC. The writer lease was tested against a real git repository on disk, not against GitLab.

### Exit criteria

| Criterion from the plan | Result | Where it is shown |
|---|---|---|
| Concurrency tests pass | Pass | `concurrent-iterations.test.ts`, `parallel-packages.test.ts`, `coordinator-concurrency.test.ts` |
| Crash tests pass | Pass | `crash-parallel.test.ts` kills a real process (SIGKILL) while one work package is committed and the other is half written; `crash.test.ts` from M1 still passes |
| Handoff tests pass | Pass, on one PC | `handoff.test.ts`, `ui/e2e/recovery.spec.ts` |

## How to try it

```bash
cd agentic-sdlc
pnpm install --frozen-lockfile
pnpm --filter @agentic-sdlc/ui build
node scripts/launch.mjs --live --iteration-budget 10 --max-iterations 3
```

Open a live iteration and choose **Agents & recovery**. You see what has been spent, each agent run and each attempt. To hand the iteration off, pause it and choose **Hand off to another computer**. On the other computer, choose **Import a handoff file** on the Home screen. Both computers need the workspace's repositories in `config/workspaces/<id>.json` and the same `policy.yaml`.

Without spending anything, the same path runs as a browser test: `pnpm --filter @agentic-sdlc/ui exec playwright test e2e/recovery.spec.ts`.

## What was built

- **Concurrent iterations.** The scheduler runs up to `--max-iterations` (default 3) iterations at once and never runs two phases of the same iteration together.
- **Parallel work packages.** A package starts when its dependencies are committed and no running package may write the same paths. At most three run at once per iteration. Branches are moved by one package at a time.
- **One artifact manifest per workspace.** Every coordinator opened on a workspace shares one write queue and re-reads the manifest before writing.
- **Spending limit.** Every agent run is recorded with its cost. Once an iteration has spent its limit, no new agent starts and the iteration blocks. An owner or approver raises the limit in the UI. A restart does not reset it.
- **Bounded retries.** A phase that fails twice with the same error is not tried a third time. Retries do not consume implementation passes.
- **Writer lease.** Before a live iteration writes code or pushes, this computer must hold the workspace's lease: a branch `agentic-lease/<workspace>` on the shared remote that only moves by fast-forward. If the remote cannot be read, the phase blocks.
- **Handoff.** Export pushes the code to `agentic-handoff/<iteration>`, saves a file with state, documents, attempts and spending, and releases the lease. Import checks the file, takes the lease and verifies that the branch is at the exact commit the file names.

## Acceptance criteria touched

| AC | Status | Evidence |
|---|---|---|
| AC-12 changed source invalidates approval | Held, from M3 | `merge.test.ts`: a branch that moved after verification is not pushed |
| AC-15 section conflicts | Pass | `coordinator.test.ts`, `coordinator-concurrency.test.ts` |
| AC-16 checkpoints with remaining budgets | Partial | Attempts, spending and code commits travel in a handoff. There is no automatic remote checkpoint after *every* phase |
| AC-18 safe parallel work packages | Pass, scripted agents | `parallel-packages.test.ts`, `crash-parallel.test.ts` |
| AC-24 import and resume on a fresh machine through the UI | Partial | `recovery.spec.ts` on one Windows PC. Not run on a second physical machine or on Linux |
| AC-29 concurrent iterations do not corrupt shared state | Pass | `concurrent-iterations.test.ts`, `coordinator-concurrency.test.ts` |
| AC-31 post-approval changes | Held, from M1 and M3 | stale-revision tests, `merge.test.ts` |
| AC-44 bounded retries, separate from passes | Pass | `budgets-and-retries.test.ts` |
| AC-47 second writer host is refused | Pass against a local git remote | `handoff.test.ts`: lease tests, including two hosts asking at the same moment |

## Verification

Full run in [`evidence/verification-run.txt`](evidence/verification-run.txt).

| Check | Result |
|---|---|
| Frozen install, lint, typecheck, schema drift, launcher check | Pass |
| Engine tests | 865 passed |
| API tests | 75 passed |
| CLI tests | 11 passed |
| UI component tests | 20 passed |
| Browser tests, with axe (WCAG 2 A and AA) on the new screens | 11 passed |

Screens: [spending limit reached](evidence/screens/01-spending-limit.png), [handed off](evidence/screens/02-handed-off.png), [continued on the second service](evidence/screens/03-continued-on-second-computer.png).

## Problems found on the way, and fixed

1. **Two coordinators on one workspace erased each other's manifest entries.** Each instance read the manifest once and wrote back its own copy. This was harmless while everything ran one at a time and would have lost documents as soon as iterations ran together. Reproduced with six failing tests before the fix.
2. **An operator could import a forged final approval.** The first version of import allowed operators. A handoff file carries gate approvals and its hash is unkeyed, so an operator could have edited in a G5 approval they are not allowed to give. Import is now owner only.
3. **A handoff file could overwrite another iteration's documents** by naming their artifact ids. Import now refuses before it touches anything.
4. **A lost download would have stranded the iteration**: it was marked handed off and the file existed only in the HTTP response. The file is now saved and can be downloaded again.

## Not done, or not proven

- **Real agents in parallel.** No live Claude run used two work packages at once.
- **Two physical machines, and Linux.** Carried to M6.
- **The lease on GitLab.** It needs permission to push `agentic-lease/*` and `agentic-handoff/*`. Push rules or branch protection on the target instance could refuse that; it has not been tried there.
- **The lease does not expire.** If the computer holding it is lost, a person has to delete the `agentic-lease/<workspace>` branch. An automatic timeout could let two computers write at once, so there is none.
- **Releases do not take the lease.** They are guarded by their own authorization and by exact-commit checks, but two computers could each start a release of the same workspace.
- **The spending limit can be overshot** by the runs already going when it is reached: up to three, each capped by `--live-budget`. A run that is killed before the CLI reports its cost is recorded as $0.
- **No workspace-wide agent cap.** Three iterations with three packages each can mean nine agents at once.
- **No per-agent stop button.** Pause stops the whole iteration.
- **Handoff and lease branches are not cleaned up.**
- **Orphaned agent processes** after the service is hard-killed were not tested. They write only into scratch directories, so they cannot change a branch, but they could keep spending until their own timeout.
- **Review.** Self-review only; no independent reviewer read this branch.
