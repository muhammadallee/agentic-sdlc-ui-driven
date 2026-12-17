---
description: Record a human decision on an open gate
argument-hint: "<iteration> <gate> approve|fix|skip [options]"
disable-model-invocation: true
---

Run this command from the repository root and report its output and exit code. Do nothing else.

```sh
node agentic-sdlc/cli/src/dc.ts gate $ARGUMENTS
```

Exit codes: 0 ok, 10 awaiting a human decision, 20 blocked, 1 failure, 2 invalid input.
