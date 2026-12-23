# Reference

Look things up here. For step-by-step help, use the [how-to guide](how-to-guide.md). For how it is built, see the [software design](software-design.md). Commands run from the `agentic-sdlc` folder.

## Contents

- [Words used](#words-used)
- [Start options](#start-options)
- [Settings](#settings)
- [Shared connections](#shared-connections)
- [Exported package](#exported-package)
- [Workspace file](#workspace-file)
- [Existing source](#existing-source)
- [Scope](#scope)
- [Pipeline templates](#pipeline-templates)
- [Release file](#release-file)
- [Roles](#roles)
- [Stages and approvals](#stages-and-approvals)
- [Iteration states](#iteration-states)
- [Release states](#release-states)
- [Terminal commands](#terminal-commands)
- [Scripts](#scripts)
- [HTTP API](#http-api)
- [Files and folders](#files-and-folders)
- [Safety rules](#safety-rules)
- [For developers](#for-developers)

## Words used

| Word | Meaning |
|---|---|
| Workspace | One product, with its GitLab projects and configuration |
| Iteration | One piece of work: a feature, a fix or a change to an existing system (brownfield) |
| Artifact | A document an agent wrote, such as the requirements, design or plan |
| Existing source | The folder of a clone from GitLab that a brownfield iteration starts from |
| Scope | Which parts an iteration builds: the backend, the frontend or both |
| Phase | A step the tool performs, such as planning |
| Gate | A point where a person must decide (G0 to G5) |
| Work package | A part of the plan given to one agent, with the files it may change |
| Pass | One round of implementation followed by verification |
| Convergence | The last check, which asks whether approved work is still missing |
| Lease | The lock that lets one computer at a time change a workspace |
| Package | A zip of an iteration: artifacts, code and state. It can be imported again |
| Handoff | Passing an iteration on to another computer. This one stops working on it, and you get its package |
| Orchestration project | The GitLab project that keeps release documents |

## Start options

Add these after `node scripts/launch.mjs`.

| Option | Default | Meaning |
|---|---|---|
| `--live` | off | Allow live iterations. They call Claude and cost money |
| `--live-model <name>` | `sonnet` | Starting model for agents |
| `--live-budget <usd>` | `2` | Most that one agent run may spend |
| `--live-timeout-minutes <n>` | `30` | Longest time for one agent run |
| `--iteration-budget <usd>` | `10` | What an iteration may spend before a person is asked |
| `--max-iterations <n>` | `3` | How many iterations may work at once |
| `--role <name>` | `owner` | `owner`, `approver`, `operator` or `viewer` |
| `--port <n>` | `4317` | Port on this computer. The service is never open to the network |
| `--data-dir <path>` | `runtime/mission-control` | Where everything is stored |
| `--no-open` | off | Print the link without opening a browser |
| `--release-poll-seconds <n>` | `15` | How often releases check GitLab |
| `--phase-delay <ms>` | `1200` | Length of each simulated phase |
| `--check` | off | Test the installation and exit |

## Settings

The owner changes the defaults on the **Settings** page or with `dc settings`. Anyone who creates an iteration can choose different values for it, within the same bounds. Later changes to the defaults do not affect iterations that already exist.

| Setting | Allowed values |
|---|---|
| Spending per iteration | $0.50 to $1,000 |
| Implementation passes | 1 up to `max_implementation_passes` in `policy.yaml` (3) |
| Attempts at a failing phase | 1 up to `max_job_attempts` in `policy.yaml` (3) |
| Claude model | `haiku`, `sonnet`, `opus`, or the one given at start |
| Spending per agent run | $0.10 to $50 |
| Time per agent run | 1 to 120 minutes |
| Wait for the pipeline after a merge | 0 to 30 minutes |
| Read every artifact of a gate before approving | on or off |

Reported spending can go slightly over a limit, because Claude reports the cost after a run.

## Shared connections

The owner sets these once in **Settings**. They hold for every workspace on this computer.

| Page | Fields | What each workspace adds |
|---|---|---|
| GitLab | Address, parent group | Its own parent group if it differs, product group, project names, and which parts it has |
| Oracle database | URL, service name, version, environment | Schema, and a pointer to its password |

The list of parent groups holds the groups that the stored token can create projects in. You can type a group instead.

The Oracle URL is `host:port/service`, with or without `jdbc:oracle:thin:@`. A URL with a user name or password in it is refused. **Test the connection** signs in as the schema and runs one query. It reads the password from this computer's credential store for the length of the test, so the pointer has to start with `os-keychain:`. Workspaces with an `oracle_check` command use that instead.

Changing the Oracle server drops the last Oracle check of every workspace that uses it, so each has to be checked again. Changing GitLab does not move projects that already exist. Tokens and passwords are never entered on these pages.

## Exported package

**Export package** makes a zip named after the iteration, such as `I-0001-saved-links.zip`.

| In the zip | Contents |
|---|---|
| `README.md` | What the iteration is and where it stands |
| `artifacts/` | The current artifacts, numbered in order |
| `code/<repository>/` | The code on the iteration's branch. For a simulated iteration, the example code |
| `iteration.json` | The state: stage, approvals, answers, attempts and what was spent. Leave it as it is |
| `git/` | The commits of the iteration's branch, as git bundles. Live iterations only |
| `manifest.json` | A SHA-256 fingerprint of each file |

Links and submodules are left out, and so is a repository that the agents only read because the iteration does not build that part. Code larger than 200 MB is refused. Exporting changes nothing.

**Import package** puts the iteration back as it was when it was exported. The workspace comes with it if this computer does not have it.

- Only an owner can import, because the package says what was approved.
- A question or review that was waiting still waits. Work that was running is paused until you press **Resume**.
- If the iteration is still open here, cancel it first. A completed one cannot be replaced. A canceled one, or one that was handed off, can.
- Every computer counts iterations from I-0001. A package is refused if its number belongs to a different iteration here.
- A live iteration needs its repositories to be set up on this computer, and only one computer may write to a workspace. To go on with it elsewhere, use **Hand off to another computer** in Details, which passes that right on. An ordinary package of a live iteration is refused elsewhere while the first computer holds it.
- The policy has to be the same on both computers.
- `.json` handoff files from older versions can still be imported. Packages from older versions have no state and cannot.

## Workspace file

`<data folder>/config/workspaces/<workspace id>.json`. A person writes it, and agents cannot change it. Unknown fields are refused.

| Field | Required | Meaning |
|---|---|---|
| `repositories.frontend`, `repositories.backend` | at least one | One block for each repository |
| `remote` | yes, unless existing source was chosen on the page | Address of the repository, without a token. It wins over the choice on the page |
| `base` | no, `main` | Branch that work starts from and merges into. With existing source, the branch chosen there |
| `checks` | yes, for work to pass | Commands that must succeed. Each is a list: the program, then its arguments. No shell is used |
| `quick_checks` | no | Cheap commands run on each agent's work before it is committed. Each must work on its own, so install dependencies first |
| `repair_attempts` | no, `2` | How often an agent may repair a failed quick check (0 to 5). Each repair counts towards spending |
| `timeout_minutes` | no, `15` | Time limit for each check (up to 120). Allow about 40 for tests that start Oracle |
| `container` | no | Run the checks in a container. See below |
| `db_path` | no, `src/main/resources/db` | Where a backend keeps its migrations |
| `oracle_check` (top level) | no | Your own command instead of the built-in Oracle test, for example when the password is in a vault. Exit code 0 means ready. Limit: 20 minutes |

| Container field | Default | Meaning |
|---|---|---|
| `runtime` | `docker` | `docker` or `podman` |
| `image` | none | For example `node:22` |
| `network` | `none` | Use `bridge` if a check downloads dependencies |

Only the checked-out code is visible in the container, at `/work`. If the container cannot start, the work stops. It never falls back to your PC. Podman on Linux has been tested; Docker Desktop on Windows has not.

## Existing source

Chosen on the page and kept in `<data folder>/config/sources/<workspace id>.json`, one folder for the backend and one for the frontend.

| Rule | Detail |
|---|---|
| The folder | A git clone on this computer with a remote called `origin`. A subfolder of the clone works too |
| Branch | The default branch of the remote, unless you enter another |
| What is read | The commit of that branch as the folder last fetched it, its files, languages and build files |
| What is left out | Changes that are not committed or not on that branch. The page warns about them |
| Credentials | A user name or token in the remote's address is dropped before it is stored |
| Backend or frontend | Decided from the files. You can choose |

The folder is never changed. Work happens on the tool's own copy of the same GitLab project.

## Scope

| How it is decided | Result |
|---|---|
| You choose **What it needs** | Your choice holds |
| The requirements ask for an API, a job or an integration, and no user interface | Backend only |
| The requirements say no API is needed, or that an existing one is used | Frontend only |
| Anything else | Both |

In a live run an agent decides, with a reason you can read at G1. In a simulated run a set of word rules does it, so say it plainly. A part that is not built has no architecture question, no tasks and no code. Iterations created before this existed build both.

## Pipeline templates

A repository without a `.gitlab-ci.yml` gets one after the first implementation pass, as a commit of its own.

| Template | Used when there is | Filled in with |
|---|---|---|
| `templates/gitlab-ci/node.yml` | `package.json` with a lint, typecheck, test or build script | Node version, lockfile, those scripts |
| `templates/gitlab-ci/maven.yml` | `pom.xml` | Java version |
| `templates/gitlab-ci/gradle.yml` | `build.gradle` and the wrapper | Java version |

The placeholders are `{{version}}`, `{{lockfile}}` and `{{steps}}`. The job is called `test`, which is also the name in the example release file. An existing pipeline is never changed.

The Node version is the first of 22, 24, 20 and 18 that is sure to fit `engines.node`, or 22 if there is none. If the range cannot be read, or asks for one exact version, no pipeline is added and you write it yourself.

## Release file

`<data folder>/config/releases/<workspace id>.json`. It names the GitLab jobs that must pass. A release cannot continue without it. It is frozen when a release is authorized, so to correct it you cancel the release and authorize a new one.

```json
{
  "jobs": {
    "frontend": ["test"],
    "backend": ["test"],
    "orchestration": ["integration", "security"]
  }
}
```

Versions have four numbers, such as `1.0.0.0`, and tags look like `v1.0.0.0`.

## Roles

The role is chosen with `--role` when the service starts. It is a guard against mistakes on one PC, not a login system.

| Action | Owner | Approver | Operator | Viewer |
|---|---|---|---|---|
| Look at everything | yes | yes | yes | yes |
| Approve gates, raise a spending limit | yes | yes | no | no |
| Authorize, resume or cancel a release | yes | yes | no | no |
| Set a workspace's schema, test the Oracle connection, choose existing source, hand off | yes | no | yes | no |
| Change default settings and shared connections, import a package | yes | no | no | no |

## Stages and approvals

| Gate | Comes after | Can be skipped | Used in |
|---|---|---|---|
| G0 Existing system baseline | Discovery | no | Brownfield only |
| G1 Requirements | Requirements | yes | All |
| G2 Specification | Specification and questions | yes | All |
| G3 Architecture | Architecture design | **no** | All, unless a fix is confirmed not to need it |
| G4 Planning | Planning | yes | All |
| G5 Final implementation | Verification | **no** | All |

To skip a gate you give a reason, the risk and what you will do instead. The rules are in `policy.yaml`. The service refuses a policy that makes G3 or G5 skippable.

Verification runs in this order, and stops at the first group that fails:

1. Fixed rules: secrets, databases other than Oracle, Oracle 19c compatibility, coding rules.
2. Your `checks`.
3. Convergence. An agent looks for missing work. Each item must quote the approved specification, plan or tasks. Items it cannot support with a quote appear as **Suggestions outside the approved scope** in the report and do not fail the work.

The same code cannot pass convergence after failing it. Something in the code has to change first.

## Iteration states

| State | Meaning |
|---|---|
| `DRAFT`, `PROVISIONING`, `READY` | Being created, or ready to start |
| `RUNNING`, `VERIFYING` | The tool is working |
| `WAITING_CLARIFICATION` | Waiting for answers or an architecture choice |
| `WAITING_GATE` | Waiting for approval |
| `FIX_REQUESTED` | A person asked for changes |
| `REAPPROVAL_REQUIRED` | Something approved has changed |
| `PAUSED` | A person paused it |
| `BLOCKED` | Needs a person. The message says why |
| `MANUAL_FIX_REQUIRED` | The agents used all their passes |
| `MR_OPEN`, `MERGING`, `MERGED` | Going into the main branch |
| `COMPLETED`, `CANCELED` | Finished |

## Release states

| State | Meaning |
|---|---|
| `AUTHORIZED` | Approved by a person |
| `WAITING_MERGES` | Waiting for every changed repository to be merged |
| `PREPARING_DOCS` | Waiting for the release documents to be merged |
| `WAITING_PIPELINES`, `READY_TO_TAG` | Checking the required jobs |
| `TAGGING`, `TAGGED` | Creating tags |
| `PUBLISHING`, `PUBLISHED` | Uploading files, or finished |
| `BLOCKED` | Stopped before any tag was made. Fix the cause and unblock |
| `PARTIAL_TAG`, `PARTIAL_PUBLISH` | Stopped partway. Fix the cause and resume. Do not delete tags |
| `CANCELED` | Cancelled before any tag was made |

A release needs the workspace lease when it is authorized and at each step that reads or changes GitLab. If another computer holds the lease, the release waits and says so.

## Terminal commands

The service must be running. Start each command with `node cli/src/dc.ts`.

| Command | Purpose |
|---|---|
| `status [iteration]` | Show all iterations, or one |
| `new-workspace <name>` | Create a workspace and print its ID |
| `new-iteration --workspace <id> --title <t> --requirements <text>` | Create a simulated iteration. Use `--requirements-file <path>` for longer text and `--flow feature\|defect_fix\|brownfield` for the type. `defect_fix` is what the page calls Fix. Live work is chosen on the page |
| `start`, `pause`, `resume`, `cancel`, `reapprove <iteration>` | Control an iteration |
| `unblock <iteration> --note <answer>` | Continue, with an optional answer for the agents |
| `answer <iteration> <question> --text <answer>` | Answer a question |
| `defer <iteration> <question> --reason <text>` | Stop until the question can be answered |
| `select <iteration> --file <selection.json>` | Choose the architecture |
| `read <iteration>` | Print the artifacts at the current gate |
| `gate <iteration> <gate> approve` | Approve |
| `gate <iteration> <gate> fix --comment <text> --target <phase>` | Ask for changes |
| `gate <iteration> <gate> skip --rationale <text> --risk <text> --control <text>` | Skip, where allowed |
| `settings` | Show defaults, or change them (owner) |

Limits for `settings` and `new-iteration`: `--budget`, `--passes`, `--attempts`, `--require-read yes|no`, `--model`, `--call-budget`, `--call-timeout`, `--pipeline-wait`.

A fix also takes `--defect-id`, `--reproduction` and `--expected`. Every command accepts `--json`, `--revision <n>` and `--data-dir <path>`.

| Exit code | Meaning |
|---|---|
| 0 | OK |
| 1 | Failed |
| 2 | The command was not valid |
| 10 | Waiting for a person |
| 20 | Blocked, or the service is not running |

## Scripts

| Script | Purpose |
|---|---|
| `scripts/launch.mjs` | Start the service |
| `scripts/setup-speckit.mjs` | Install the pinned Spec Kit, only for this tool |
| `scripts/gitlab-token.mjs <address>` | Store the everyday token. Add `--release` for the release token, or `--delete` to remove one |
| `scripts/oracle-password.mjs <name>` | Store the password of a database schema for the Oracle test. Add `--delete` to remove it |
| `scripts/build-decisions.mjs` | Rebuild the decision page. `--check` only tests that it is current |
| `scripts/smoke-live.mjs`, `scripts/smoke-slice.mjs` | Development tests that call Claude and **cost money** |

## HTTP API

The API is at `http://127.0.0.1:<port>/api/v1` and serves only this computer. The page signs in with the one-time link. The terminal client uses a token in `server.json`, which stops working when the service stops.

Requests that change an iteration need an `idempotency-key` header and the `expected_revision` you last saw. If something changed in between, the request is refused.

| Path | Purpose |
|---|---|
| `GET /policy`, `/capabilities`, `/settings` | Rules, features and versions |
| `GET, PUT /preferences` | Default settings |
| `GET, PUT /connections`, `POST /connections/gitlab/check` | Shared GitLab and Oracle settings, and a check of GitLab |
| `GET /connections/gitlab/groups` | The groups the stored token can create projects in |
| `GET, PUT /workspaces/:id/sources` | Existing source of a workspace |
| `GET, POST /workspaces` | List or create workspaces |
| `PUT /workspaces/:id/database` | Set the schema and credential pointer on the shared server |
| `GET /workspaces/:id/database/readiness`, `PUT …/profile`, `POST …/check` | Oracle status, describe the database, or test the connection |
| `POST /workspaces/:id/gitlab/preview`, `…/apply` | Set up GitLab |
| `POST /workspaces/:id/releases/preview`, `…/releases` | Review or authorize a release |
| `GET, POST /iterations` | List or create iterations |
| `GET /iterations/:id` and `/artifacts`, `/work`, `/changes`, `/gate-views`, `/manual-fix` | Details of an iteration |
| `GET /iterations/:id/package` | Artifacts, code and state as a zip |
| `POST /packages` | Import that zip, sent as `application/zip` |
| `POST /iterations/:id/handoff`, `POST /handoffs` | Pass an iteration on, or import the older JSON file |
| `GET /releases`, `/releases/:id` | Releases |
| `GET /events` | Live updates |

The routes are defined in `api/src/server.ts`.

## Files and folders

| Path | Contents |
|---|---|
| `api/`, `cli/`, `ui/`, `engine/` | Service, terminal client, web page and the core logic |
| `guidelines/` | Rules the agents follow. A change can reopen approvals |
| `templates/frontend-react/`, `templates/gitlab-ci/` | Starter project for a new frontend, and first pipelines |
| `policy.yaml` | Gate rules and upper limits |
| `toolchain.lock.json` | Tested versions of every tool |
| `runtime/mission-control/` | Your data: journal, artifacts, configuration and local copies of code. Not in git |
| `docs/decisions/` | Decisions. Open `auto-adrs.html` in a browser |
| `docs/threat-model.md`, `docs/m6/risk-assessment.md` | Security and risks |

## Safety rules

These cannot be switched off in Settings:

- Architecture (G3) and final implementation (G5) always need a person, except where a fix is confirmed not to touch the architecture.
- The tool never merges into `main`, and never moves or deletes a release tag.
- It never removes tag protection. If `v*` is open to anyone below Maintainer, the release stops.
- Agents have no shell. They can change only the files their work package names.
- Oracle is the only database allowed in generated backends.
- Every required pipeline job must pass on the exact commit being released.
- Tokens and database passwords stay in the operating system's password store.

## For developers

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm schemas:check
pnpm --filter @agentic-sdlc/ui e2e
node scripts/build-decisions.mjs --check
```

Browser tests need Chrome. Tests need several hundred megabytes of temporary space.

To record a new decision, add it to `docs/decisions/auto-adrs.md`, add a plain-language summary to `docs/decisions/summaries.txt`, and run `node scripts/build-decisions.mjs`. Current development status is in [m7/handoff.md](m7/handoff.md).
