# M6 report: alternate flows and hardening

17 December 2026 · branch `feature-agentic/m6-flows-hardening` · local commits only, nothing pushed

## Summary

Defect Fix and Brownfield work from the UI, there is a settings screen, and the two-computer release scenario passes. Hardening found three real bugs in work from earlier milestones; all three are fixed.

**This is not production ready.** It has never run against a real GitLab, and no backend written by an agent has run against Oracle. Of the 66 acceptance criteria, 19 are proven, 24 pass against stand-ins, 13 are partly done and 10 are not built (counts as of 18 December 2026, after the post-M6 work). Details: [acceptance-matrix.md](acceptance-matrix.md).

## Exit criteria

| The plan asks for | Result |
|---|---|
| Defect Fix and Brownfield | Done. Browser-tested with simulated phases, engine-tested with scripted agents. Not yet run with real Claude |
| Manual fix | Done (built in M3, still passing) |
| Portability | **Partly.** Handoff between two data directories on this PC. Linux blocked: Docker not running |
| Security | **Partly.** Repositories can no longer instruct agents. Build and test commands are still unsandboxed |
| UI settings, responsive, accessibility | Done. Settings are read-only; every screen passes axe and fits 390 px |
| Mockup compliance | **Partly.** Derived screens still need your eye |
| 1.0.0.0 and 1.0.0.1 across two machines | Done with two separate journals on one PC against the in-memory GitLab, including all-repo, subset, failure before tags and partial-tag recovery |
| Evidence for all ACs, known limitations | [acceptance-matrix.md](acceptance-matrix.md), and below |
| Setup and operations guide | [../operations-guide.md](../operations-guide.md) |
| Approved risk assessment | Done. Approved by the owner on 17 December 2026 for sandbox use only: [risk-assessment.md](risk-assessment.md) |

## Try it

```sh
cd agentic-sdlc
node scripts/launch.mjs
```

- **Brownfield:** New iteration → Brownfield → Start. It stops at G0 before any requirements work.
- **Defect Fix:** finish one Feature first, then New iteration → Defect fix. At G1, tick the two "Leave out" boxes. It goes straight to planning and keeps the approved architecture.
- **Settings:** top bar → Settings.

## What was found and fixed

1. **A `CLAUDE.md` in an application repository was obeyed by our agents.** Since M3, the agent writing the code and the agent deciding whether the work is finished both loaded it as instructions. Such files are now renamed before an agent starts, so they are readable and inert. Checked on the real CLI, root and nested, before and after: [evidence](evidence/real-claude-untrusted-files.json). Commit `9edf76f`.
2. **An iteration could be reported as merged when none of its code was in main.** The merge check accepted any merged request from the same branch name, and a second computer's first iteration has the same branch name as the first computer's. It now requires the verified commit to be in the merged request. Commit `c34c745`.
3. **A second computer could not make the next release.** The previous version and its baselines were read from the local journal only, so it proposed 1.0.0.0 again. They are now read from the manifest published in GitLab. Commit `c34c745`.

Also: a remote URL with a token in it is now refused, without repeating the token in the error.

## Verification

| What | Result |
|---|---|
| Engine tests | 913 passed |
| API tests | 77 passed |
| CLI tests | 12 passed |
| UI component tests | 20 passed |
| Browser tests (real service, Chrome, axe) | 15 passed |
| Lint, typecheck, frozen install, 14 schemas, launcher check | passed |

Output: [evidence/verification-run.txt](evidence/verification-run.txt). Screens: [evidence/screens/](evidence/screens/).

Real Claude was used for the check in finding 1. One full live feature run was also attempted after the changes; Spec Kit's analyze step blocked it at planning ("target repository is not identified") before it reached implementation, so **there is no completed end-to-end live run on the M6 code.** Spend in M6: about $0.12.

## Known limitations

In the order I would fix them.

1. Build and test commands run repository code on this PC without a sandbox.
2. Never run against a real GitLab. No sandbox token was provided.
3. ~~Never run against Oracle, or on Linux.~~ Both were run after M6 closed: [Linux](evidence/linux-run.txt), [Oracle with a reference app](../m0/evidence/s4-oracle.json). Still open: a backend written by an agent, against Oracle.
4. `CLAUDE.md` and `AGENTS.md` are never generated into application repositories (AC-04). The generator exists; nothing calls it.
5. No API inventory CSV (AC-58), and the backend and frontend engineering rules in AC-59 to AC-64 are guidance to agents with no check behind them.
6. Spec Kit's `checklist` step is not run (AC-48).
7. Iteration numbers are per computer. Two computers working on one workspace can both create `I-0002`; a reused number no longer causes a false merge, but it is confusing.
8. Releases do not take the writer lease.
9. Handoff files are hashed, not signed.
10. Guidelines can be viewed in Settings but are edited in git.
11. Review of this code was by its author. No independent review was run.

## Decisions taken without asking

AUTO-ADR-051 to 055 in [../decisions/auto-adrs.md](../decisions/auto-adrs.md): when a defect fix may skip stages, the G0 gate, hiding repository agent files, reading the last release from GitLab, and what counts as merged.
