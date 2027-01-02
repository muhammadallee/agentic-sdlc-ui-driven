# Reference

Look things up here. For step-by-step help, use the [how-to guide](how-to-guide.md). For how it is built, see the [software design](software-design.md). Commands run from the `agentic-sdlc` folder.

## Contents

- [Words used](#words-used)
- [Start options](#start-options)
- [Settings](#settings)
- [Shared connections](#shared-connections)
- [Exported package](#exported-package)
- [Workspace file](#workspace-file)
- [Checks and the place they run](#checks-and-the-place-they-run)
- [Before a build](#before-a-build)
- [Existing source](#existing-source)
- [Service catalogue](#service-catalogue)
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
| Service catalogue | The list of every service, over all workspaces, with its API contract |
| API contract | An OpenAPI 3 document: endpoints, payloads and how callers sign in |
| Existing source | The folder of a clone from GitLab that a brownfield iteration starts from |
| Scope | Which parts an iteration builds: the backend, the frontend or both |
| Phase | A step the tool performs, such as planning |
| Review, G0 to G5 | A point where a person must decide. The API and the terminal commands say `gate` |
| Work package | A part of the plan given to one agent, with the files it may change |
| Pass | One round of implementation followed by verification |
| Final check | The last check, which asks whether approved work is still missing |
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
| Read every artifact of a review before approving | on or off |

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
| `manifest.json` | The SHA-256 of each file, to notice a change |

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

Optional. The page can set everything most products need. `<data folder>/config/workspaces/<workspace id>.json` is written by a person, and agents cannot change it. Unknown fields are refused. What was saved under **Checks** on the page wins over `checks` and `container` here.

| Field | Required | Meaning |
|---|---|---|
| `repositories.frontend`, `repositories.backend` | at least one | One block for each repository |
| `remote` | no, if the workspace has a GitLab project or existing source for it | Address of the repository, without a token. It has to be the same project as on the page, or the build does not start |
| `base` | no, `main` | Branch that work starts from and merges into. With existing source, the branch chosen there |
| `checks` | no, if they are set on the page | Commands that must succeed. Each is a list: the program, then its arguments. No shell is used |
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
| `network` | `none` | For the checks. Use `bridge` only if a check itself needs the network |
| `prepare` | none | Up to 5 commands that install what the checks need. They run first and may use the network. If one fails, no check runs |

Only the checked-out code is visible in the container, at `/work`. If the container cannot start, the work stops. It never falls back to your PC. Podman on Linux has been tested; Docker Desktop on Windows has not.

## Checks and the place they run

Set on the page and kept in `<data folder>/config/checks/<workspace id>.json`. It is about this computer, so it is not part of an exported package.

| Rule | Detail |
|---|---|
| Commands | One per line: a program and its arguments. Quotation marks work. There is no shell, so `&&` and `|` do not |
| In a container | The install commands may use the network, the checks may not |
| Directly on this computer | Only an owner can choose it. The install commands run first, and then the checks |
| Another address | The answer belongs to one repository. For another address the tool asks again |
| Files that steer an installation | Agents may not write `.npmrc`, `.yarnrc`, `.yarnrc.yml` or `.pnpmfile.cjs` |

## Before a build

A live iteration looks at these things after G4 and before every implementation pass. If something is missing, it waits at **Prepare** and spends nothing. An iteration without live agents skips this.

| Looked at | In place when |
|---|---|
| GitLab projects | The setup is complete, and there is a project for each part the plan changes |
| GitLab token | One is stored for that server on this computer |
| Address | The GitLab project, the existing source and the workspace file name the same project |
| Code | The repository can be read and has the branch the work starts from |
| Checks | The commands and the place are set |
| Docker or Podman | It answers, if the checks run in a container |
| Oracle database | The connection test says Ready, if the work uses data that exists already |
| Oracle for the tests | Docker or Podman answers, if the work has new data and the checks run directly on this computer |
| Existing tables | They are as you approved them |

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

A repository belongs to one workspace. If another workspace already uses it, as its source or as its GitLab project, the tool refuses it and names that workspace. Start the work there.

Existing source for the backend appears in the [service catalogue](#service-catalogue) at once.

## Service catalogue

The **Services** page lists every service of every workspace. For each one it shows:

- what it is for and what it can do
- the git repository, the folder inside it, and the GitLab project
- where it runs
- how callers sign in and what they may do
- every endpoint with its parameters, request and response payloads
- the OpenAPI document, with its earlier versions
- which iterations created and extended it

**How a service gets there**

| When | What is added |
|---|---|
| An iteration with a backend is merged | The service it created, or a new version of the one it extended |
| You point a workspace to an existing backend | The service, with the contract if the repository has a file named `openapi` or `swagger` (`.json`, `.yaml` or `.yml`) in OpenAPI 3 |

The architect writes the entry and the contract as part of the design you approve at G3. The planned work also writes the contract into the repository. After the merge, the file in the code is used. If it is missing or cannot be read, the approved design is used, and the page says which of the two it was.

**Editing.** An owner or operator can correct the words and addresses and add a contract. Enter the addresses where a service runs yourself, because the tool does not deploy anything. Addresses with a user name or password are refused, and known kinds of secrets in a contract are removed.

**Service advice.** The architect looks twice at where new work belongs, if the catalogue has at least one service and a backend may be built. You decide once.

| When | What happens |
|---|---|
| At the start | The architect compares the request with the catalogue and the work in progress. If the request is not clear enough, you answer up to three questions about the business. The answers go into the requirements |
| When the requirements are written | The architect compares each requirement and gives its advice. You see it in the review of the requirements (G1). Approving them follows the advice. To differ, press **Choose differently** and say why |

The advice is one of these:

| Advice | Meaning |
|---|---|
| Extend an existing service | The work goes into its code and its contract grows |
| Build a new service | It gets its own entry |
| Change no service | The work only uses what is there |

You decide. If you differ from the advice you must say why, and the reason is recorded. If you choose a service of another workspace, the iteration moves to that workspace, because the code is there. The architecture stage does not ask the same question again.

Some cases need no decision:

- The catalogue is empty. The work becomes the first service.
- You report a defect and name the service that has it. The fix goes there.
- The requirements need no backend.

If you extend a service whose code existed before this tool, that code is read and you approve the baseline (G0). Code of the same workspace is read before the requirements are written. Code of another workspace is read after you confirm at G1 that the work belongs there. The requirements are then written and approved again only if the baseline changes them. A fix goes without a baseline.

A new service in a workspace that has one already shares its backend project, in a folder of its own such as `services/returns`. The review shows the folder. If it needs a project of its own, start the work in another workspace.

An iteration changes one service. If others have to change too, the page lists them as separate work.

Services from practice runs are marked, and live iterations never see them. A practice run never changes a real service.

## Scope

| How it is decided | Result |
|---|---|
| You choose **What it needs** | Your choice holds |
| The requirements ask for an API, a job or an integration, and no user interface | Backend only |
| The requirements say no API is needed, or that an existing one is used | Frontend only |
| Anything else | Both |

In a live run an agent decides, with a reason you can read at G1. In a simulated run a set of word rules does it, so say it plainly. A part that is not built has no architecture question, no tasks and no code. Iterations created before this existed build both.

The requirements also say whether data is kept:

| Data | What it means for the build |
|---|---|
| Nothing is stored | Oracle is not asked for or mentioned. A database script in the code fails the check |
| New data | The tests start an Oracle of their own and throw it away, so Docker or Podman has to run on this computer. No schema is needed for the build. A database administrator creates the real one before this runs for real |
| Data that exists already | The workspace needs its schema, tested, before the build starts |

You see each part at G1 with the requirement that causes it. **Change what it needs** sends the requirements back with your answer, and they are written again for it. If the design later finds that data is needed after all, G3 cannot be approved. It takes you back to the requirements with the correction filled in.

Iterations from before this was asked need a tested schema for every backend, as they did.

## Existing tables

For a live iteration whose data exists already, the structure of the schema is read and approved after G1, before the specification.

| | |
|---|---|
| What is read | From the data dictionary: tables, columns with type and whether they may be empty, primary, unique and foreign keys. In a read-only transaction. No rows, views, triggers, check rules or defaults |
| Which user | The schema itself, or **User that signs in** if you entered one. Only tables that this user may see are found. Keys to tables it may not see are marked as such |
| How the tables are created and changed | Taken from the files of existing code, if a baseline was made. Otherwise the page says unknown |
| Where it is kept | `artifacts/<iteration>/existing-tables.<fingerprint>.json`. It travels with an exported package |
| Who may read and approve | Owner, approver and operator may read. Owner and approver may approve |

A change to one of these tables needs an approval by name, at G3. A fix without an architecture stage asks for it at G4, which then cannot be skipped. New tables are part of the design and need no approval of their own.

The final check compares the database scripts in the code with what was approved. A script that alters, drops, renames, indexes or fills another existing table fails it. It reads `.sql` files and Liquibase files, and leaves test folders out. It does not see SQL that is put together in program code.

Before every build the tables are read again and compared. A difference stops the build at **Prepare**.

Practice runs skip all of this.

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
| Approve reviews, raise a spending limit | yes | yes | no | no |
| Authorize, resume or cancel a release | yes | yes | no | no |
| Set a workspace's schema, test the Oracle connection, choose existing source, hand off | yes | no | yes | no |
| Change default settings and shared connections, import a package | yes | no | no | no |

## Stages and approvals

| Review | Comes after | Can be skipped | Used in |
|---|---|---|---|
| G0 Existing system baseline | Discovery | no | Changes to existing code. Comes after G1 if the work moved to another workspace there |
| G1 Requirements | Requirements, and the advice about the service | yes. The advice is then followed | All |
| G2 Specification | Specification and questions | yes | All |
| G3 Architecture | Architecture design | **no** | All, unless a fix is confirmed not to need it |
| G4 Planning | Planning | yes | All |
| G5 Final implementation | Verification | **no** | All |

To skip a review you give a reason, the risk and what you will do instead. The rules are in `policy.yaml`. The service refuses a policy that makes G3 or G5 skippable.

Verification runs in this order, and stops at the first group that fails:

1. Fixed rules: secrets, databases other than Oracle, Oracle 19c compatibility, coding rules.
2. Your `checks`.
3. Final check. An agent looks for missing work. Each item must quote the approved specification, plan or tasks. Items it cannot support with a quote appear as **Suggestions outside the approved scope** in the report and do not fail the work.

The same code cannot pass the final check after failing it. Something in the code has to change first.

What failed is compared with the passes before, without times, line numbers and other things that differ from run to run. If everything an earlier pass failed on has come back, the iteration is `BLOCKED` although passes are left. Continuing after that, or a fix by hand, starts the comparison afresh. Practice runs are not compared.

The time in a run record is counted from the start. **Working** contains the time the service was stopped in the middle of a stage, because nobody noted when it stopped.

## Iteration states

| State | Meaning |
|---|---|
| `DRAFT`, `PROVISIONING`, `READY` | Being created, or ready to start |
| `RUNNING`, `VERIFYING` | The tool is working |
| `WAITING_CLARIFICATION` | Waiting for answers, an architecture choice, the existing tables, or the preparation of the build |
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
| `record <iteration>` | What a run cost, how long it worked, how long it waited for a person, and how often an old failure came back. Markdown, or data with `--json` |
| `setup <iteration>` | Show what the build of a live iteration still needs. Exit code 10 if something is missing |
| `start-build <iteration>` | Start the build once nothing is missing |
| `unblock <iteration> --note <answer>` | Continue, with an optional answer for the agents |
| `answer <iteration> <question> --text <answer>` | Answer a question |
| `defer <iteration> <question> --reason <text>` | Stop until the question can be answered |
| `select <iteration> --file <selection.json>` | Choose the architecture |
| `read <iteration>` | Print the artifacts at the current review |
| `gate <iteration> <gate> approve` | Approve. At G1 also `--extend <service>`, `--new-service <name>` or `--no-service` with `--reason <text>`, to differ from the advice that `read` shows. With `--tables ORDERS,CUSTOMERS` you approve changes to existing tables |
| `tables <iteration>` | Show the existing tables that were read. `read --shared yes\|no\|unknown` reads them again, `approve [--redesign]` approves what was read last |
| `gate <iteration> <gate> fix --comment <text> --target <phase>` | Ask for changes. With `--target requirements` also `--builds backend\|frontend\|both` and `--data none\|new\|existing` |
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
| `GET /workspaces/:id/checks`, `PUT …/checks/:role` | How each repository is checked: `install`, `checks` and `place` |
| `GET /iterations/:id/spec-kit-files` | The files Spec Kit wrote for a live run. `/spec-kit-files/:file` gives the content of one, by the `id` in the list |
| `GET /iterations/:id/record` | What a run cost and how long it waited, as `record` and as `markdown` |
| `GET /iterations/:id/preview` | Whether the built page can be opened at G5, or why not |
| `GET /iterations/:id/preview/open` | Sends the browser to the built page, at a host name of its own on this computer |
| `GET /iterations/:id/results` | The result of each requirement, and the results that no longer apply |
| `POST /iterations/:id/results` | A person's own result at G5: `requirement_id`, `value` (`shown`, `failed` or `unknown`) and `note`. Owner or approver |
| `GET /iterations/:id/setup`, `POST …/start-build` | What the build still needs, looked up now, and starting it |
| `GET /services`, `/services/:id` | The service catalogue, and one service with its contract |
| `PUT /services/:id` | Correct a service. Needs the `expected_revision` you last saw |
| `GET /services/:id/openapi?version=n` | The OpenAPI document as a file. Without a version, the latest |
| `GET /iterations/:id/tables`, `POST …/tables/read`, `POST …/tables/approval` | The existing tables: what was read last, reading them again with `shared` (`yes`, `no`, `unknown`), and approving with `fingerprint` and optionally `redesign` |
| `POST /iterations/:id/service/decision` | Only for iterations that were asked about their service before it became part of G1. Otherwise send `service` with the approval of G1: `action` (`enhance`, `new`, `none`), `service_id`, `name`, `reason` |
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
| `policy.yaml` | Rules of the reviews, and upper limits |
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
