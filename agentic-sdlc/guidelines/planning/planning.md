# Planning stage

- Split work into tasks (TASK-001) that each name the files they touch, the tests that prove them and their dependencies.
- Every acceptance criterion maps to at least one test (TEST-001).
- Schema changes are versioned Oracle migrations with a stated rollback or forward-fix path.
- Record every new or changed endpoint for the API inventory, with its version and classification.
- The API inventory and the OpenAPI contract of a backend are files in the repository at `artifacts/product/api/api-inventory.csv` and `artifacts/product/api/openapi.yaml`. A work package that writes them names those paths in its allowed paths, and the contract uses the same URLs as the controllers, because verification compares them.
- The `x-audience` of an endpoint follows the requirements: an endpoint only our own frontend calls is `frontend` and its URL is not versioned. Everything else is versioned as `/api/v<n>/...`. Decide this once in the specification and use it everywhere.
- The documents of the specification stage (`research.md`, `quickstart.md`, `data-model.md`, `contracts/`) are kept by Mission Control with the iteration. Never assign a task that writes one of them into an application repository, because the implementation cannot, and verification then reports it as work that remains. Put the manual check steps for criteria without an automated test in the plan itself.
