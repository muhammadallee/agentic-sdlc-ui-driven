# ADR-SYS-004: Fastify for the local control API

## Status
Accepted 2026-12-17 (owner waived milestone approval stops, AUTO-ADR-024).

## Context
Mission Control needs a loopback REST API with cookie auth, Origin and CSRF checks, structured validation errors and SSE (§1.1, §10). This was not a risky unknown, so M0 did not spike it; it is exercised for the first time in M1.

## Decision
Fastify 5.12.10, bound to `127.0.0.1`, validating requests with the engine's Zod contracts.

## Alternatives
- Express: present in the prototype but unused; weaker typing and no built-in schema hooks.
- Raw `node:http`: fewer dependencies, but we would hand-write routing, cookies and body limits in security-sensitive code.

## Consequences
One well-known dependency. Handlers stay thin: they authenticate, validate and call the engine.

## Related Requirements
Plan §1.1, §10, §11; AC-01, AC-25, AC-45.
