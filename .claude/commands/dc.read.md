---
description: Print the documents of the gate an iteration is waiting at; counts as reading them when the service asks for that before approving
argument-hint: "<iteration>"
disable-model-invocation: true
---

Run this command from the repository root and report its output and exit code. Do nothing else.

```sh
node agentic-sdlc/cli/src/dc.ts read $ARGUMENTS
```

Exit codes: 0 ok, 20 no gate is waiting (or Mission Control is not running), 1 failure.
