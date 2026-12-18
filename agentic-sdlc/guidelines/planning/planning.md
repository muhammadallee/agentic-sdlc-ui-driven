# Planning stage

- Split work into tasks (TASK-001) that each name the files they touch, the tests that prove them and their dependencies.
- Every acceptance criterion maps to at least one test (TEST-001).
- Schema changes are versioned Oracle migrations with a stated rollback or forward-fix path.
- Record every new or changed endpoint for the API inventory, with its version and classification.
- The API inventory and the OpenAPI contract of a backend are files in the repository at `artifacts/product/api/api-inventory.csv` and `artifacts/product/api/openapi.yaml`. A work package that writes them names those paths in its allowed paths, and the contract uses the same URLs as the controllers, because verification compares them.
- The `x-audience` of an endpoint follows the requirements: an endpoint only our own frontend calls is `frontend` and its URL is not versioned. Everything else is versioned as `/api/v<n>/...`. Decide this once in the specification and use it everywhere.
