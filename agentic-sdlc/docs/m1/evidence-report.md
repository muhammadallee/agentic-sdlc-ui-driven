# M1 evidence report

**Date:** 2026-12-17 · **Branch:** `feature-agentic/m1-foundation` · **Machine:** Windows 10, Node 22.23.3

## Summary

M1's exit criterion is met on Windows: Mission Control starts, pauses and resumes a durable flow, and rejects stale and unauthorized operations. Every phase in that flow is **simulated**. No model, Spec Kit, GitLab or Oracle call is made yet.

Linux has not been run (Docker is still unavailable on this machine).

## Try it

```sh
cd agentic-sdlc
pnpm install --frozen-lockfile
node scripts/launch.mjs
```

A browser opens. Choose **Start a new iteration**, then **Start**, and approve the gates as they appear. Ctrl+C stops the service; state is kept in `runtime/mission-control/`.

## Exit criteria

| Required (plan §13) | Proven by |
|---|---|
| UI starts a durable mock flow | E2E `a feature goes from intake to completed, surviving a killed service while paused` |
| UI pauses and resumes it | Same test. The service is killed with `SIGKILL` while paused, restarted, then resumed to COMPLETED |
| Stale operations are rejected | E2E `a decision made against a stale view is refused`; API `returns 409 for a stale revision` |
| Unauthorized operations are rejected | E2E `without a session there is no access`; API viewer, origin, CSRF and Host tests; engine `who may do what` |

## Acceptance criteria touched

| AC | Status after M1 | Evidence |
|---|---|---|
| AC-01 UI bootstrap, authenticated API | Met for bootstrap and auth | `scripts/launch.mjs --check`, E2E, `api/test/api.test.ts` |
| AC-11 Approve / Fix / conditional Skip | Met in the engine and UI | `engine/test/engine.test.ts` gates, `engine/test/policy.test.ts`, `ui/test/components.test.tsx` |
| AC-13 Stop after 3 failed passes | Met for the stop. Manual-fix capture is M3 | `stops for a manual fix after three failed passes` |
| AC-25 UI follows DESIGN.md, mutations via API | Partial. Design review by the owner is outstanding | [Screenshots](evidence/screens/), ESLint import boundary in `ui/` |
| AC-27 Crash recovery | Met for simulated phases. External operations come with M2 to M4 | `engine/test/crash.test.ts` (real process kill between side effect and commit) |
| AC-31 Stale revisions, changed inputs | Partial: stale revisions and changed gate artifacts. Source SHAs need real repos | `refuses to approve if an artifact changed after the gate opened` |
| AC-44 Bounded retries, separate from passes | Met for simulated phases | `engine/test/engine.test.ts` budgets |
| AC-45 UI and CLI parity, no duplicate execution | Met | `cli/test/dc.test.ts` parity, API idempotency test |
| AC-46 Secrets excluded | Partial: logs, events and readiness. Prompts and handoffs do not exist yet | API `logging` and readiness tests |
| AC-52 Architecture selection | Partial: screen, validation and gating. Real recommendations are M3 | E2E, `architecture selection` tests |
| AC-53 Non-default selection with rationale | Partial: selection and rationale. Generated code following it is M3 | E2E picks Feature-Sliced Design with a rationale |

## Verification

Fresh run, [full output](evidence/verification-run.txt):

| Check | Result |
|---|---|
| Frozen install, lint, typecheck (4 packages) | pass |
| Engine tests | 267 / 267 |
| API tests | 31 / 31 |
| CLI tests | 10 / 10 |
| UI component tests | 11 / 11 |
| End-to-end, real Chrome, real service | 4 / 4 |
| Accessibility (axe, WCAG 2 A and AA) | no violations on empty home, live flow, clarification dialog, architecture selection, G5 dialog, details |
| JSON Schema drift | none |

## Screens

| Screen | Screenshot | Design source |
|---|---|---|
| Live flow at G1 | [01](evidence/screens/01-live-flow-g1.png) | Ported from `UI.zip` |
| Clarification dialog | [02](evidence/screens/02-clarification.png) | Ported from `UI.zip` |
| Architecture selection | [03](evidence/screens/03-architecture-selection.png) | **Derived**, no design asset existed |
| G5, Skip disabled | [04](evidence/screens/04-g5-skip-disabled.png) | Ported from `UI.zip`, plan behaviour |
| Details with Oracle readiness | [05](evidence/screens/05-details-completed.png) | Partly **derived** |

## Issues found and fixed before closing

| Issue | Fix |
|---|---|
| With a gate dialog open, a newly created iteration could take over the screen and receive the Approve meant for the first one. The stale-revision check did not catch it, because both were at the same revision | Dialogs are bound to the iteration and gate they were opened for. E2E regression test added, seen failing first |
| A Fix at G5 was accepted when all three passes were used, leaving an iteration that blocked again after every unblock | The Fix is refused with the reason (AUTO-ADR-028). Regression test added, seen failing first |

## Not done, or not proven

- **Linux:** no run yet. Needs Docker.
- **Defect fix and Brownfield** can be selected but run the same simulated feature flow. Their real behaviour is M6.
- **Manual-fix capture:** the iteration stops in `MANUAL_FIX_REQUIRED` and says so. Capturing the fix is M3.
- **Iterations run one phase at a time**, across all iterations. Parallel execution is M5.
- **The Material Symbols font is 4 MB** because the full set is bundled. It is served locally, so this has not mattered; it can be subset later.
- **Review:** self-review by the agent that wrote the code. No independent reviewer has looked at this branch.
