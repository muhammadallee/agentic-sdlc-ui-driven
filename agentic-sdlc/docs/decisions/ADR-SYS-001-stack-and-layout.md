# ADR-SYS-001: Orchestration stack and workspace layout

## Status
Accepted 2026-12-17 (owner waived milestone approval stops, AUTO-ADR-024).

## Context
The plan requires a Node/TypeScript core, a React UI and pinned versions chosen after a compatibility spike (§1.1), with the directory layout from §2.1. The supplied UI prototype uses TypeScript 7.

## Decision
- Node 22.23.3, pnpm 12.14.0, TypeScript 6.0.3 strict, ESM, Zod 4.6.7, Vitest 5.1.2, ESLint 10.17.0 with typescript-eslint 8.76.0.
- One pnpm workspace rooted at `agentic-sdlc/`, with packages `engine`, `api`, `cli`, `ui`.
- Zod is the source of truth for contracts. JSON Schema files are generated and drift-checked.
- State machines are data tables in `engine/src/state/transitions.ts`.

## Alternatives
- TypeScript 7.0.2: does not install with typescript-eslint 8.76.0, which requires `<6.1.0` (evidence: `docs/m0/evidence/s0-toolchain.json`).
- Hand-written JSON Schema: would need a second set of types kept in sync by hand.

## Consequences
The prototype's TypeScript 7 pin is lowered to 6.0.3 when its components are ported. TypeScript 7 can be revisited when typescript-eslint supports it.

## Related Requirements
Plan §1.1, §2.1, §5.5; AC-01, AC-63.
