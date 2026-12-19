---
description: Show the Mission Control defaults for limits, the agents and the review rule, or change them (owner only)
argument-hint: "[--budget <usd>] [--passes <n>] [--attempts <n>] [--require-read yes|no] [--model <name>] [--call-budget <usd>] [--call-timeout <min>] [--pipeline-wait <min>]"
disable-model-invocation: true
---

Run this command from the repository root and report its output and exit code. Do nothing else. With no arguments it only shows the defaults.

```sh
node agentic-sdlc/cli/src/dc.ts settings $ARGUMENTS
```

Exit codes: 0 ok, 1 failure, 2 invalid input (a value outside what policy.yaml allows), 20 Mission Control is not running.
