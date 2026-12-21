# Setting up and running Mission Control

Commands run from the `agentic-sdlc/` folder. Tested on Windows 10. **Never run on Linux or macOS yet.**

## 1. Install

You need Node 22.23+, pnpm 12, and git. For live iterations you also need Claude Code, signed in, plus [uv](https://docs.astral.sh/uv/). Exact versions are in `toolchain.lock.json`.

```sh
pnpm install --frozen-lockfile
node scripts/setup-speckit.mjs      # only for live iterations
node scripts/launch.mjs --check     # prints {"ok":true,...} if the install works
```

## 2. Try it without spending anything

```sh
node scripts/launch.mjs
```

A browser opens. Create a workspace, create an iteration, press Start. Phases are simulated: no model is called and nothing leaves the PC.

The launch link works once. If you lose the session, restart the command.

## 3. Start options

Add these after `node scripts/launch.mjs`.

| Option | Default | What it does |
|---|---|---|
| `--live` | off | Allows live iterations. **They call Claude and cost money** |
| `--live-model <name>` | `sonnet` | The starting value of the setting "The Claude model the agents use" (Settings can change it) |
| `--live-budget <usd>` | `2` | The starting value of "What one agent run may spend" |
| `--live-timeout-minutes <n>` | `30` | The starting value of "How long one agent run may take" |
| `--iteration-budget <usd>` | `10` | The starting value of "Spending per iteration, before a person is asked" |
| `--live-timeout-minutes <n>` | `30` | Time limit for one agent run |
| `--max-iterations <n>` | `3` | Iterations that may have a phase running at once |
| `--role <name>` | `owner` | `owner`, `approver`, `operator` or `viewer` |
| `--port <n>` | `4317` | Loopback port |
| `--data-dir <path>` | `runtime/mission-control` | Where state is kept |
| `--no-open` | | Print the link instead of opening a browser |

## 4. Connect GitLab

Use a sandbox group first. It has run once on a gitlab.com sandbox ([evidence](m6/evidence/real-gitlab.md)) and not on a self-hosted GitLab (see the risk assessment).

1. Store two tokens in the OS credential store. They are separate on purpose: the first opens merge requests, only the second can tag and publish.

   ```sh
   node scripts/gitlab-token.mjs https://gitlab.example.com
   node scripts/gitlab-token.mjs https://gitlab.example.com --release
   ```

   Each token needs the `api`, `read_repository` and `write_repository` scopes, and its account must be a Maintainer (or Owner) of the group. The tool does not check that the two tokens differ: use two.

2. In Mission Control, open the workspace's GitLab panel, preview the group and projects, and confirm.

## 5. Configure a workspace for live work

Two files in the data directory. A person writes both; agents cannot change them.

`config/workspaces/<workspace id>.json`: where the code is and what "it works" means.

```json
{
  "repositories": {
    "frontend": {
      "remote": "https://gitlab.example.com/acme/links/web.git",
      "base": "main",
      "checks": [["npm", "ci"], ["npm", "test"]]
    },
    "backend": {
      "remote": "https://gitlab.example.com/acme/links/api.git",
      "base": "main",
      "checks": [["./mvnw", "-B", "verify"]]
    }
  }
}
```

- Each check is a program and its arguments. There is no shell.
- **Checks run the repository's code on this PC as you**, unless you give them a container (below). Without one, only point a workspace at a repository whose build scripts you would run yourself.
- Never put a token in `remote`. It is refused.
- `db_path` (backend, optional): where DDL and migrations live, used in the generated `CLAUDE.md` and `AGENTS.md`. Default `src/main/resources/db`.
- `timeout_minutes` (optional, up to 120): how long each check of that repository may run. Default 15. A backend whose tests start an Oracle container needs about 40: a fresh container takes about six minutes to start.
- `quick_checks` (optional): cheap commands, each as a program and its arguments, that run on what each work package's agent wrote, before it is committed. Use lint, the type check and unit tests. When one fails, the same agent is given the failure and tries again. A command here must be able to run on its own: for a frontend that means it installs what it needs first, for example `["npm","ci","--ignore-scripts"]` as the first entry, which needs `network: "bridge"` if you run it in a container. They run in the same container as `checks`. What they leave behind is never committed.
- `repair_attempts` (optional, 0 to 5): how many times an agent may be asked to fix what `quick_checks` found in its package. Default 2. These attempts are not implementation passes. Each is an agent run that counts against the iteration's spending. After the last attempt the work is committed anyway, and verification reports whatever still fails.
- `oracle_check` (top level, optional): the command that proves the approved Oracle instance can be reached and migrated, as a program and its arguments. You write it, and it holds or reaches the credentials itself: Mission Control never sees them. Exit code 0 is a pass. Press "Run the Oracle check" on the Oracle panel (owner or operator). Until a check has passed for the linked profile, Oracle readiness is BLOCKED and backend work cannot be verified. The check has a 20 minute limit, runs with the same minimal environment as the build checks, and what it prints is kept with credential-like text removed.

To run a repository's checks in a container, add `container` to it:

```json
"frontend": {
  "remote": "https://gitlab.example.com/acme/links/web.git",
  "checks": [["npm", "test"]],
  "container": { "runtime": "docker", "image": "node:22", "network": "none" }
}
```

- `runtime` is `docker` (default) or `podman`.
- Only the checked-out code is mounted, at `/work`. Nothing else from the PC is visible.
- `network` is `none` unless you set `bridge`. Checks that download dependencies (`npm ci`, Maven) need `bridge` or an image that already contains them.
- If the container cannot start, the iteration blocks. It does not fall back to running on the PC.

`config/releases/<workspace id>.json`: which pipeline jobs must pass before anything is tagged.

```json
{
  "jobs": {
    "frontend": ["test"],
    "backend": ["test"],
    "orchestration": ["integration", "security"]
  }
}
```

Without this file a release blocks.

## 6. Daily use

| You want to | Do this |
|---|---|
| Build a feature | New iteration → Feature → Live. Answer questions and decide at each gate |
| Fix a defect | New iteration → Defect fix. At G1, leave out the stages the assessment says are untouched |
| Change an existing system | New iteration → Brownfield. Read the baseline and approve G0 first |
| Merge | Merge the merge request in GitLab, then press Unblock |
| Release | Releases → review the scope → Authorize. Tags follow by themselves once every required job is green |
| See limits and versions | Settings |
| Change the limits, the agents or the review rule for everything | Settings → Defaults for every iteration (owner): spending per iteration, unattended implementation passes, attempts at a failing phase; the Claude model, what one agent run may spend and how long it may take; how long to wait for CI after a merge; and "Read every document of a gate before approving". Or `dc settings --budget 5 --attempts 4 --model opus --call-budget 3 --call-timeout 45 --pipeline-wait 10 --require-read yes`. The ceilings come from `policy.yaml`: passes can be lowered but never raised above it |
| Use other limits for one iteration | New iteration, step 2 → "Limits for this iteration". It starts with the defaults and you change what you need. Or `dc new-iteration … --budget 3 --passes 2 --model haiku`. Every setting in the Defaults list can be chosen here. Later changes to the defaults do not reach an iteration that already started |
| Read before approving | When the rule is on, showing a document in the gate dialog counts as reading it, and a document that changed must be shown again. On the command line run `dc read <iteration>` first. Requesting a fix is never held back |

The same actions from a terminal: `node cli/src/dc.ts --help`, or the `/dc.*` commands in Claude Code.

## 7. When something stops

| You see | Why | What to do |
|---|---|---|
| Blocked, "to be merged" | A person has to merge | Merge in GitLab, press Unblock |
| Blocked, "is merged, but the pipeline for … is running" | The merge started a pipeline on `main`. Mission Control waits up to three minutes for it by itself and blocks only if it is still running | Wait for it to finish, press Unblock |
| Blocked, "analysis found problems" or another question for you | An agent needs a decision it may not make | Write the decision under **Your answer** and press Continue (or `dc unblock <id> --note "..."`). The stopped phase runs again with your answer |
| Waiting for a manual fix | Three implementation passes failed verification | Fix the branch yourself and capture the fix, or authorize a new run |
| Over the spending limit | The iteration reached `--iteration-budget` | Agents & recovery → raise the limit, or cancel |
| Re-approval needed | A guideline or an approved document changed | Read what changed, approve again |
| Release blocked, names a commit | `main` contains work no selected iteration produced | Check the commit. Accept it by name at authorization, or remove it |
| Release `PARTIAL_TAG` | Some tags were created, then something failed | Read the status, fix the cause, press Resume. **Do not delete the tags that exist** |
| Release `PARTIAL_PUBLISH` | Tags exist, assets or release notes are incomplete | Press Resume |
| "published from another computer, but its release-manifest.json…" | The last release's manifest cannot be read, so there is no safe baseline | Restore the file in the orchestration project's package registry (`agentic-release/<version>`) |
| "already running for …" | A second service on the same data directory | Stop the first one |

## 8. Moving work to another computer

1. Old PC: Agents & recovery → Export handoff. This pushes the iteration branch and downloads a file.
2. New PC: install as above, add the GitLab token and the workspace config, then Home → Import handoff (owner only).
3. **Only import a file from someone you trust.** It carries approvals and is not signed.

Start new iterations for one workspace from one computer at a time. Iteration numbers are per computer, so two computers can both produce an `I-0002`.

## 9. Backup and upgrade

- Stop the service, then copy the data directory. That is the whole backup: journal, documents, configs, local clones. Tokens are not in it.
- To upgrade: stop, back up, pull, `pnpm install --frozen-lockfile`, `pnpm --filter @agentic-sdlc/ui build`, start.
