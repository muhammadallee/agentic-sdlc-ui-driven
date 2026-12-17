# ADR-SYS-003: Drive Claude Code through the CLI

## Status
Accepted 2026-12-17 (owner waived milestone approval stops, AUTO-ADR-024).

## Context
Plan §4.1 asks for a compatibility spike before choosing between the Claude Code CLI and the Agent SDK. Both passed structured output, usage reporting and cancellation in S1.

## Decision
The Claude adapter spawns the pinned CLI: `claude -p --output-format stream-json --verbose`, always with:
- `--permission-mode dontAsk` and **path-scoped** allow rules: `Read(./**)`, plus `Edit(./**)` only for runs that may write
- `--tools` naming only the tools the run needs, and never a shell
- `--strict-mcp-config`, explicit `--setting-sources`, `--no-session-persistence`
- `--max-budget-usd` and an engine-side wall-clock timeout that kills the process tree
- `--json-schema` when a structured result is expected, re-validated by the engine

## Alternatives
- Agent SDK 0.3.351: works, and has a `maxTurns` option. It adds a second dependency wrapping the same binary, and cancellation took about 7 s against about 0.5 s for a process-tree kill. It remains the fallback behind the same adapter interface.
- Bare `--allowedTools Read,Write`: **rejected as unsafe.** S1b showed it reads and writes outside the working directory.
- `--restricted`: blocks escapes, but also blocked the legitimate in-workspace write by a project skill in S1b.

## Consequences
Turn count is bounded indirectly, by budget and wall-clock time. The containment probe (S1b) must be re-run on every Claude Code upgrade, because it is a security boundary.

## Related Requirements
Plan §4.1, §5.7; AC-05, AC-18, AC-30, AC-48.
