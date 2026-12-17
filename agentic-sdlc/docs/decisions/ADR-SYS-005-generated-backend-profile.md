# ADR-SYS-005: Java and Oracle profile for generated backends

## Status
Accepted 2026-12-17 (owner waived milestone approval stops, AUTO-ADR-024). Live Oracle verification is still outstanding.

## Context
Generated backends must use Spring Boot 4.x with Oracle Database only; the plan recommends Java 21 subject to compatibility (§5.1, §5.4).

## Decision
Spring Boot 4.2.0 targeting Java 21, Maven Wrapper 3.9.9, ojdbc17 23.26.4.0.0, Flyway 12.11.0 with `flyway-database-oracle`, Hibernate 7.4.15, Testcontainers 2.0.5 with `gvenzl/oracle-free:23-slim-faststart` pinned by digest. A Maven enforcer rule bans other database drivers.

## Alternatives
- Java 25: the same project compiles on it. No reason found yet to depart from the plan's recommendation.
- Liquibase: allowed by the plan. Flyway was tried first and resolved without friction.
- H2 or PostgreSQL for tests: forbidden.

## Consequences
The app and its integration test compile on JDK 21 and JDK 25. They have **not** yet run against a database, because Docker was unavailable during M0. This must pass before M3 generates a backend.

## Related Requirements
Plan §5.1, §5.4; AC-56, AC-57.
