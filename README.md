# Agentic SDLC, driven from a web page

Describe the software you want. AI agents write the requirements, design, plan and code, and you approve each stage in a web page. The result reaches your GitLab as a merge request that a person reviews and merges.

**Status:** approved for sandbox use on one PC. Not ready for production.

## Try it

You need Node.js 22.23 or a later 22 version, pnpm 12 and git.

```sh
cd agentic-sdlc
pnpm install --frozen-lockfile
node scripts/launch.mjs
```

This opens the page in your browser. Simulated runs are free and call no AI. They also show example artifacts, code and a pipeline.

## Read next

- [How-to guide](agentic-sdlc/docs/how-to-guide.md): set up, run and generate a project
- [Reference](agentic-sdlc/docs/reference.md): options, files, commands and states
- `agentic-sdlc/docs/architecture/overview.html`: how it works, without technical terms. Download it or open your local copy in a browser
- [Architecture in depth](agentic-sdlc/docs/architecture/in-depth.md): the engine, the agents, Spec Kit and Claude, and why it is built this way
- [Pictures of real runs](agentic-sdlc/docs/live-runs/screens/README.md): the tool at work, and the software it built
- [Software design](agentic-sdlc/docs/software-design.md): how it is built, and why
- `agentic-sdlc/docs/decisions/auto-adrs.html`: the decisions made along the way, in plain language. Download it or open your local copy in a browser
- [Risk assessment](agentic-sdlc/docs/m6/risk-assessment.md): what could go wrong and what is not proven
