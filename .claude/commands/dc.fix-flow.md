---
description: Start a Defect Fix iteration in Mission Control
argument-hint: "--workspace <id> --title <title> --requirements <text> --defect-id <id> --reproduction <text> --expected <text>"
disable-model-invocation: true
---

Run this command from the repository root and report its output and exit code. Do nothing else.

```sh
node agentic-sdlc/cli/src/dc.ts new-iteration --flow defect_fix $ARGUMENTS
```

Exit codes: 0 ok, 10 awaiting a human decision, 20 blocked, 1 failure, 2 invalid input.
