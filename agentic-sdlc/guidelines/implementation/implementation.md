# Implementation stage

- Write the failing test first. Change only paths allowed by the work package.
- Validate input at the boundary, keep transactions in the service layer and return versioned REST responses.
- React code is typed strictly, keeps server state out of components and meets WCAG 2.1 AA.
- Do not weaken, skip or delete tests to make a build pass. Report the failure instead.
- The engine checks these by reading the code, and a change that breaks one fails verification:
  - Backend: every controller route is in `artifacts/product/api/api-inventory.csv` (header `s.no,api,security`, rows sorted by the API column, serial numbers 1, 2, 3...) and in `artifacts/product/api/openapi.yaml` with an `x-audience` of frontend, internal, partner or public. Frontend-exclusive URLs are unversioned. Every other URL is versioned as `/api/v<n>/...`. Business endpoints show Basic Auth, and Spring Security uses `httpBasic`.
  - Backend: constructor injection only, `@Valid` on every `@RequestBody`, no queries built by joining strings, no empty `catch`, no `RestTemplate` (use `RestClient` or `@HttpExchange` with timeouts and an explicit `spring.threads.virtual.enabled`), SLF4J only (no `System.out`, no secrets in log arguments), and `spring-boot-starter-actuator` plus OpenTelemetry or micrometer-tracing in `pom.xml`.
  - Frontend: `strict` TypeScript, exact versions of react and typescript, `lint` and `typecheck` scripts, a dependency rule (`no-restricted-imports`, eslint-plugin-boundaries or dependency-cruiser), colours only through design tokens, network calls only in `src/api/`, no credentials in the bundle or in browser storage.

