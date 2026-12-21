# AGENTIC-SDLC working agreement

The product is in `agentic-sdlc/`. Start with `agentic-sdlc/docs/m7/handoff.md` and `agentic-sdlc/docs/m7/evidence-report.md` for the current work. Check the live working tree before relying on either snapshot. This file concerns development of the orchestrator, not the instructions generated for application repositories.

## Resuming shared work

1. From the repository root run `rtk proxy git status --short --branch`, `rtk proxy git log -5 --oneline`, `rtk proxy git diff --stat` and `rtk proxy git diff --cached --stat`. Inspect untracked product files too. A clean diff against one commit alone misses shared work.
2. Read the current implementation contract, the latest entries in `agentic-sdlc/docs/decisions/auto-adrs.md` and the relevant tests. Verify which M7 behaviors already exist. Do not regenerate earlier milestones or reapply a patch just because an older report describes a failure.
3. If another session is active, agree on separate files or worktrees with the owner before concurrent edits. Re-read each overlapping file and inspect its diff immediately before writing. Preserve existing hunks and evidence. Avoid bulk replacements, branch switches, resets, cleanup and staging unrelated changes.
4. Keep tests local by default. Use the M7 verification commands. Record the exact scope, failures, exclusions and pending work in the handoff. Live Claude, GitLab, Oracle or publication actions need explicit authorization.

Keep this pointer short. Update the handoff when ownership or the next safe task changes.
