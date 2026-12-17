# ADR-SYS-002: SQLite library for the execution journal

## Status
Accepted 2026-12-17 (owner waived milestone approval stops, AUTO-ADR-024).

## Context
The engine needs a local durable journal and queue with transactional state-plus-event writes (§1.1, §1.6). Both `node:sqlite` and `better-sqlite3` work on this machine.

## Decision
Use `better-sqlite3` 13.2.0, behind a small journal interface owned by the engine. Only the engine process opens the database.

## Alternatives
- `node:sqlite`: no dependency, but it is experimental on Node 22 and prints a warning on every start. Good candidate to switch to once stable.
- A server database: the plan rules out an external service for the orchestration runtime.

## Consequences
One native dependency. It installed from a prebuilt binary in about 8 seconds on Windows. Linux has not been exercised yet (Docker was unavailable during M0); the M1 Linux run covers it.

## Related Requirements
Plan §1.1, §1.6, §8; AC-27, AC-44.
