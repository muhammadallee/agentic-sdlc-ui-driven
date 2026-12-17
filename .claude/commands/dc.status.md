---
description: Show Mission Control iterations and what they are waiting for
argument-hint: "[iteration]"
disable-model-invocation: false
---

Run this command from the repository root and report its output and exit code. Do nothing else.

```sh
node agentic-sdlc/cli/src/dc.ts status $ARGUMENTS
```

Exit codes: 0 ok, 10 awaiting a human decision, 20 blocked, 1 failure, 2 invalid input.
