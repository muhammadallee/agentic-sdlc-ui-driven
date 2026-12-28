# Software design

This document explains how Agentic SDLC is built and why. It is for people who will change it, review it or decide whether to rely on it. To use the tool, read the [how-to guide](how-to-guide.md). To look up an option or a file format, use the [reference](reference.md). How the engine, the agents, Spec Kit and Claude work together is in [Architecture in depth](architecture/in-depth.md).

*Describes the code as of 23 December 2026.*

## Contents

1. [What it does](#1-what-it-does)
2. [Ideas behind the design](#2-ideas-behind-the-design)
3. [The parts](#3-the-parts)
4. [The life of an iteration](#4-the-life-of-an-iteration)
5. [Deciding what to build](#5-deciding-what-to-build)
6. [Agents](#6-agents)
7. [From plan to code](#7-from-plan-to-code)
8. [Checking the code](#8-checking-the-code)
9. [Existing systems](#9-existing-systems)
10. [GitLab: projects, pipelines and merging](#10-gitlab-projects-pipelines-and-merging)
11. [Releases](#11-releases)
12. [Oracle](#12-oracle)
13. [Data](#13-data)
14. [The API and the page](#14-the-api-and-the-page)
15. [Security](#15-security)
16. [When things go wrong](#16-when-things-go-wrong)
17. [Simulated runs](#17-simulated-runs)
18. [Testing](#18-testing)
19. [Limits and open questions](#19-limits-and-open-questions)
20. [Where to change what](#20-where-to-change-what)

## 1. What it does

You describe software in plain words. AI agents write the requirements, the design, the plan and the code. You approve each stage before the next one starts. The result reaches your GitLab as a merge request, and a person merges it. Later you can release several finished pieces of work together.

The tool runs on one computer, for one person at a time. It is not a shared server.

**It aims to:**

- keep a person in charge of every decision that matters
- leave a record of who approved what
- survive a crash, a restart or a lost connection without losing or repeating work
- keep the cost of agents within a limit you set

**It does not aim to:**

- merge or deploy by itself
- replace code review
- support databases other than Oracle for the backends it builds

## 2. Ideas behind the design

Six rules explain most of the choices in the code.

1. **Agents suggest, the engine decides.** An agent returns text or files. Only the engine changes the state of the work, writes to git or talks to GitLab.
2. **An approval belongs to exact content.** When you approve something, its fingerprint (a SHA-256 hash) is stored. If the content changes later, the approval no longer counts and you are asked again.
3. **Write down first, then act.** The engine records what it is about to do before it does it. After a crash it can tell what was finished.
4. **When unsure, stop and ask.** A missing setting, a strange answer or an unreachable server pauses the work with a message. The engine does not guess.
5. **The rules live outside the agents.** Limits, file permissions and mandatory approvals are enforced in code. Nothing written in a prompt or a repository can switch them off.
6. **Secrets stay where they are.** Tokens and passwords stay in the operating system's password store. They are read when needed and never written to files, logs or prompts.

## 3. The parts

```mermaid
flowchart LR
  P[Person] --> UI[Web page]
  P --> CLI[Terminal client]
  UI --> API[API on 127.0.0.1]
  CLI --> API
  API --> E[Engine]
  E --> J[(Journal, SQLite)]
  E --> F[Artifacts and settings, files]
  E --> C[Claude Code and Spec Kit]
  E --> G[Own copies of the repositories]
  E --> GL[GitLab]
  API --> K[Password store]
  API --> O[(Oracle)]
```

| Part | Folder | What it does |
|---|---|---|
| Engine | `engine/` | All rules and all state. It does not know that a web page exists |
| API | `api/` | Starts the engine, signs people in, and offers the engine over HTTP. It also reads the password store and tests Oracle |
| Web page | `ui/` | Shows the state and sends decisions. It keeps no state of its own that matters |
| Terminal client | `cli/` | The same actions as commands |

Everything is TypeScript. Node runs the engine, the API and the terminal client directly, without a build step. The page uses React and is built with Vite.

Inside the engine:

| Folder | Responsibility |
|---|---|
| `engine/` | The central object, scheduling, limits, scope and simulated runs |
| `state/` | The allowed state changes, as tables |
| `journal/` | The database file and its lock |
| `artifacts/` | The only code that writes shared artifacts |
| `claude/`, `speckit/` | Starting agents, and running Spec Kit steps |
| `live/` | The real work: discovery, documents, code, checks, merging, fixing by hand |
| `gitlab/`, `release/` | Projects in GitLab, and releases |
| `portable/` | Packages, moving work, and the lock between computers |
| `architecture/`, `guidelines/`, `policy/` | Architecture options, rules for agents, and rules for gates |
| `platform/` | Safe file writing, path checks, zip files, hiding secrets |

## 4. The life of an iteration

An **iteration** is one piece of work in a **workspace**, which is one product. It goes through phases. Some phases end at a **gate**, where a person decides.

```mermaid
flowchart LR
  D[Discovery] --> G0{G0}
  G0 --> R[Requirements]
  R --> G1{G1}
  G1 --> S[Specification and questions]
  S --> G2{G2}
  G2 --> A[Assessment, your choice, design]
  A --> G3{G3}
  G3 --> P[Planning]
  P --> G4{G4}
  G4 --> I[Implementation]
  I --> V[Verification]
  V -->|fails| I
  V --> G5{G5}
  G5 --> M[Merge]
```

There are three kinds:

| On the page | Name in the code | What is different |
|---|---|---|
| Feature | `feature` | The normal path. No discovery and no G0 |
| Fix | `defect_fix` | At G1 you may leave out the specification and architecture stages, if the assessment says the fix does not touch them |
| Brownfield | `brownfield` | Has a discovery of the existing code, approved at G0. A feature becomes this when a person decides to extend code that was there before |

**State changes are data.** `state/transitions.ts` lists every allowed change: the command, the states it may start from, the state it leads to, and the roles that may give it. No row gives anything to an agent. A change that is not in the table cannot happen.

**At a gate you can** approve, ask for a fix, or skip with a written reason. G0, G3 (architecture) and G5 (final result) cannot be skipped, and the engine refuses to start with a policy that says otherwise.

**Asking for a fix** names the phase to go back to. That phase and all later ones run again, with your comment. The old versions stay readable, so you can compare them.

**Approvals can expire.** Before each phase the engine compares the approved artifacts and guidelines with what is on disk now. If something differs, the iteration waits for a new approval and names the file.

**Two people cannot overwrite each other.** Every iteration has a revision number. A decision carries the number you were looking at. If it is out of date, the decision is refused and the page shows the new state.

## 5. Deciding what to build

Not every request needs both a backend and a frontend. The **scope** of an iteration says which parts are built.

- You can choose it when you create the iteration.
- Otherwise the requirements agent decides, and gives a reason in one sentence. You see it at G1.
- If the request does not make it clear, both are built. Leaving out something you wanted is worse than showing one question too many.

Everything after that follows the scope:

| Step | Effect of a backend-only scope |
|---|---|
| Architecture | The agent is asked for backend advice only. You choose no frontend architecture, and an answer that includes one is refused |
| Planning | A task for the frontend makes the plan invalid |
| Reading | Agents may read both repositories, so that a change does not break the other part |
| Implementation | Only the backend repository is changed, and only that one is in the package or handed off |
| Visual Flow | The frontend stage says "Not needed" |

A frontend-only scope works the same way. The code is in `engine/src/engine/scope.ts` and `architecture/catalogue.ts`.

GitLab projects belong to the workspace, not to one iteration. So the workspace form has its own choice, **Parts of this product**. No project is made for a part you leave out, and you can add it later.

## 6. Agents

An agent is one run of Claude Code without its screen. It gets a folder, a prompt, a money limit and a time limit. When it ends, the folder is thrown away.

| Rule | How it is enforced |
|---|---|
| No commands | Agents get tools for reading, searching and, when needed, writing. There is no shell |
| Only their own folder | File permissions name the folder. The engine also compares every changed path afterwards |
| No settings from the repository | A run stops if the folder holds agent settings. Files that agents load by name are hidden during the run |
| Bounded cost | Money is reserved before a run starts, so runs side by side cannot pass the limit together |
| Bounded time | After the time limit the whole process tree is stopped |
| Checked answers | Where the engine needs data, the answer must match a schema. The engine checks it again itself |

Text from repositories and requirements is marked as data in the prompt. That helps, but the protection does not depend on it. An agent that is misled still has no shell, no token and no access outside its folder.

**Spec Kit** provides the methods for the specification, plan, checklist, tasks and analysis. It is pinned to one version. Its steps run in a temporary folder. Results go back to the shared files only through the coordinator, which refuses a change made against an old version.

**Guidelines** in `guidelines/` tell agents how to work. Your answers and fix comments outrank them.

## 7. From plan to code

The approved plan ends with a list of **work packages**. Each one names a repository, the paths it may change, what to build, which tests to write, and which packages come first.

For each package the engine:

1. makes a plain copy of the branch without git data
2. lets one agent work in it
3. runs the quick checks, if you configured any, and gives a failure back to the agent a limited number of times
4. compares what changed with the allowed paths
5. makes one commit, or throws everything away

Up to three packages run side by side, if their paths cannot overlap.

The work is on the branch `feature-agentic/<iteration>`, in the engine's own copy of the repository. Your working folders are not involved.

Some files are written by the engine only:

- **New projects** start from a checked template, because an agent cannot produce a real lockfile.
- **New libraries** are requested by the agent with an exact version. The engine adds them without running their scripts, and lists them for you at G5.
- **The first pipeline** is made from a template (see [section 10](#10-gitlab-projects-pipelines-and-merging)).
- **`CLAUDE.md` and `AGENTS.md`** are added if the repository has none.

## 8. Checking the code

Verification has three layers. The next one runs only if the one before it passed.

1. **Fixed rules**, checked by the engine: secrets, databases other than Oracle, SQL that Oracle 19c does not know, coding rules.
2. **Your commands**, such as build, lint and tests. They can run in a container.
3. **Convergence.** An agent compares the code with the approved artifacts and looks for missing work. It has to quote the approved text for each item. What it cannot quote is shown as a suggestion and does not fail the work.

An agent can make the result worse, but it cannot turn a failed check into a pass. If the code has not changed, it cannot pass convergence after failing it.

A failure starts a new pass with the findings, three passes at most. After that a person takes over. You can edit in GitLab, or push from a clone, and all checks run again on your commits.

## 9. Existing systems

A brownfield iteration starts from **existing source**: a folder on this computer that you cloned from GitLab.

```mermaid
flowchart LR
  You[You enter a folder] --> Look[Engine reads it]
  Look --> Save[Saves the GitLab address, branch and commit]
  Save --> Copy[Makes its own copy from GitLab]
  Copy --> Disc[Agents describe the system]
  Disc --> G0{You approve, G0}
  G0 --> Rest[Requirements and the rest]
  Rest --> Where{Existing service or new one?}
```

**Why a folder, and why is it only read?** People know where their clone is, and it already knows its GitLab address. The engine uses the folder to find that address and to show what it holds. It never writes there, so it cannot disturb unfinished work. The price is that changes you have not pushed are not included. The page tells you so.

**Reading the system.** Agents describe the structure, interfaces, database, tests and risks. The result is an artifact with a baseline. If the existing backend uses a database other than Oracle, you can approve G0 only if you name the approved plan for moving it.

**Existing service or new microservice?** For an existing system, the architect chooses between those two and gives a reason. The instruction is to prefer the existing service unless there is a concrete reason, such as separate releases or scaling. You make the final choice. Keeping the change in the existing service never needs a written reason. Other differences from the advice do.

A new microservice goes into `services/<name>` in the backend repository, with its own build and data. We chose a folder over a new GitLab project so that one merge request holds the whole change. You can split it off later.

The code is in `live/source.ts` and `live/discovery.ts`.

### The service catalogue

The catalogue answers one question before anything is designed: does a service for this exist already? Keeping it is a duty of the architect, on top of recommending and designing the architecture.

```mermaid
flowchart LR
  R[New request] --> A[First look]
  C[(Catalogue and work in progress)] --> A
  A -->|clear| P{Person decides}
  A -->|unsure| Q[Questions]
  P --> G[Requirements, approved at G1]
  Q --> G
  G --> K[Check, requirement by requirement]
  C --> K
  K -->|agrees| D
  K -->|nothing decided, or it disagrees| P2{Person decides}
  P2 --> D[Design with API contract, approved at G3]
  D --> M[Merge]
  M --> C
```

- **One catalogue, many workspaces.** Each service belongs to one workspace, and each repository does too. That keeps the owner of a service clear.
- **Two stages, one decision.** `service_fit` looks at the request and `service_check` at the approved requirements. A short request often does not say enough, and a forced answer would be a guess, so only the first look may be `unsure`. Both are added when an iteration is created, if there is a service to compare with and a backend may be built. Iterations from before this keep their stages.
- **Questions are about the business, not about services.** They are answered before the requirements are written, so the answers end up in the requirements.
- **The check is quiet when it agrees.** It also stays quiet when it repeats advice that a person already turned down with a reason.
- **A late choice can bring a late baseline.** Extending code that was there before adds `discovery` to the iteration, after G1 if that is when it was decided. Discovery then also says whether the approved requirements still hold. Only if they do not, approving G0 sends the work back to the requirements.
- **A named service.** A person can name it when creating the iteration. For a feature it is a preference the architect may argue against. For a defect it settles the matter.
- **A person decides.** The decision stores who, when, the reason and whether it followed the advice. Later agents get it as a fact.
- **Choosing a service of another workspace moves the iteration there.** No repository has been written to at that point. A baseline of the first workspace is dropped and made again.
- **The contract is approved, then checked against the code.** The design carries the entry as a JSON block, so G3 covers it. After the merge the engine reads the contract file from the merged code, and falls back to the design. The entry is saved in the same transaction as the merge result.
- **Contracts are versions.** Nothing is overwritten, and an unchanged contract makes no new version.
- **Practice runs stay apart.** Live iterations are never told about services from practice runs.

The code is in `engine/src/catalogue/`: `openapi.ts` reads contracts, `drafts.ts` holds the block in the design, `fit.ts` the advice and decision, and `store.ts` the tables.

## 10. GitLab: projects, pipelines and merging

**Setting up.** A workspace has up to three projects: backend, frontend, and an orchestration project called `agentic-sdlc` for the records. You choose the parent group from a list of the groups your token can use. The engine shows a preview, and creates only what you confirm. Existing projects are connected without changing their settings. Every step can be repeated safely after an interruption.

**Two identities.** One token is for daily work and one for releases. The engine never uses one in place of the other.

**Pipelines.** A merge counts as done only when a pipeline has passed. A new repository has none, so the engine adds a `.gitlab-ci.yml`:

- The templates are in `templates/gitlab-ci/` for Node, Maven and Gradle. Teams can edit them.
- The engine fills in the version and the scripts it finds. It takes over only a version number and the names of known scripts, so text from a repository cannot end up as a command.
- If it cannot tell how the project is built, it adds nothing and says so.
- A pipeline that exists is never changed, and agents may not touch it. Pipelines run with the project's credentials, so only the engine's reviewed template or a person writes one.

**Merging.** The engine pushes the branch and opens a merge request. A person merges it. The engine then checks that the merged code is the code that was verified, and waits for the pipeline.

**One computer at a time.** A branch in the repository says which computer may write to a workspace. Git accepts only one of two pushes made at the same moment, so it works as a lock without another server.

## 11. Releases

A release collects merged iterations and gives every changed repository the same version tag.

```mermaid
flowchart LR
  A[Authorized] --> B[All merged] --> C[Documents merged] --> D[Pipelines passed] --> E[Tagged] --> F[Published]
```

- You authorize exact commits. A commit that did not come from an approved iteration must be accepted by name.
- Just before each tag, the engine checks the commits, pipelines and tag protection again.
- Tags are never moved or deleted. If only some could be created, the release stops as `PARTIAL_TAG` and goes on from there after you fix the cause.

## 12. Oracle

Oracle is the only database allowed for generated backends. The settings are split by who shares them:

| Shared by all workspaces | Separate for each workspace |
|---|---|
| URL, service name, version, environment | Schema, and a pointer to the password |

**Testing the connection.** The API signs in as the schema with Oracle's own Node driver and runs one small query. No Oracle client is needed. It reads the password from the password store for the length of the test. Common Oracle errors are explained in plain words.

The test is in the API, not in the engine, so the engine never handles a database password.

**Your own check.** A workspace can name a command as `oracle_check`. It replaces the built-in test. That is for passwords in a vault, or for a check that also tries your migrations.

Backend work cannot pass verification until the database has been tested and is ready. Changing the shared settings makes the last test invalid.

## 13. Data

Everything is in one data folder, `runtime/mission-control` by default. The folder kept its first name so that existing data still works.

| What | Where |
|---|---|
| Workspaces, iterations, events, jobs, agent runs, releases, defaults | `journal.db`, a SQLite file |
| Service catalogue and every version of each API contract | `journal.db`. It is not part of an exported package |
| Artifacts | Files, one version for each time a phase ran |
| Checks for a workspace | `config/workspaces/<id>.json`, written by a person |
| Existing source | `config/sources/<id>.json`, written by the page |
| Jobs a release needs | `config/releases/<id>.json`, written by a person |
| Copies of repositories | `repositories/` |
| Temporary agent folders | `work/`, `staging/` |

**The journal.** Each iteration is stored as one document with its revision. A state change, its event and the answer to the request are saved together, so there is no half-saved decision. Events are only added, never changed. The engine holds an exclusive lock on the file, so a second engine cannot open it.

**Repeated requests.** Every command has a unique key. If the page sends the same command twice, for example after a lost connection, the second one gets the first answer.

**Packages.** An export holds the artifacts, the code, the commits and the state, with a fingerprint for each file. Fingerprints find damage. They do not prove who made the package, so import only from people you trust.

## 14. The API and the page

The API is plain HTTP with JSON. The page also keeps one connection open for live updates. Each event has a number, so after a lost connection the page asks for everything after the last one it saw.

The page has five places:

| Place | Question it answers |
|---|---|
| Visual Flow | Where is the work, and what does it need from me? |
| Details | What was written, built, decided and spent? |
| Workspaces | What belongs to this product? |
| Releases | What is ready to ship? |
| Settings | What do all workspaces share? |

Some choices worth knowing:

- **Artifacts show a summary first.** It is made from the artifact's own first paragraph and headings. No agent is called for it. The full text opens in a dialog, formatted or raw. In a gate review the full text is shown at once, because you are about to approve it.
- **The queue is grouped by what an iteration needs from you**, not by date.
- **Formatted text is safe.** Artifacts come from agents, so the page builds the formatting itself and never inserts HTML from them.
- **Problems with a form appear at its top**, where you see them without scrolling.

The visual rules are in [ui/DESIGN.md](../ui/DESIGN.md).

## 15. Security

The [threat model](threat-model.md) lists every threat. In short:

| Risk | Protection |
|---|---|
| Another website calls the service | It listens on this computer only. Host, origin, session and a per-session token are checked |
| Someone reuses the sign-in link | The link works once. The session is lost when the service stops |
| An agent leaves its folder or changes a pipeline | No shell, limited file access, and every changed path is compared with the plan |
| Text in a repository misleads an agent | The agent cannot approve, push, merge or read tokens |
| Something changes after approval | Fingerprints are compared again before each step |
| Secrets leak | Password store only. Addresses with a password in them are refused or cleaned. Output is filtered |
| Generated code harms this computer | Checks can run in a container without network. **This is optional**, and without it the code runs as you |

Two weak points to know about:

- Roles prevent mistakes. They are not a login system, because anyone with your computer account can choose any role.
- An agent process receives most of your environment variables. It has no tool to read them, but do not start the service from a terminal that holds secrets in variables.

## 16. When things go wrong

| What happens | What the engine does |
|---|---|
| The service stops during a phase | On restart the phase is marked as interrupted and runs again. Finished work packages are recognised by a line in their commit and not repeated |
| An agent fails or gives a bad answer | It tries again, up to the limit, then asks you |
| The spending limit is reached | No new agent starts. You can raise the limit or cancel |
| GitLab cannot be reached | The work waits with a message. Nothing is assumed to have succeeded |
| A release fails halfway | It keeps what exists and goes on from there |
| The page loses its connection | It says so, reconnects and catches up |
| A settings file is wrong | The work stops and names the file and the field |

## 17. Simulated runs

A simulated iteration uses the same engine, states, gates and page as a real one. Only the workers are replaced, so it is free and takes seconds.

It writes artifacts from your own words, and a small working example: an API, a page or both, with tests and a `.gitlab-ci.yml`. The example uses only what Node includes, so its pipeline installs nothing. It keeps its data in memory, so it does not need Oracle. Every artifact says that it comes from a practice run. The engine's tests run the example's own tests.

## 18. Testing

| Layer | What is tested |
|---|---|
| Engine | Rules, state tables, crashes and restarts, real git repositories in temporary folders, a stand-in GitLab |
| API | Sign-in, permissions, every route, the Oracle test with a stand-in database |
| Page | Components on their own |
| Browser | Whole journeys in Chrome, with an accessibility check on the main screens and a check at phone width |

No automatic test calls Claude, a real GitLab or a real Oracle. Two scripts do so on purpose, `smoke-live.mjs` and `smoke-slice.mjs`, and they cost money.

## 19. Limits and open questions

- It has been run on Windows 10 only.
- It has never run against a self-hosted GitLab 16.8 or an Oracle 19c database, the intended targets.
- The built-in Oracle test, existing source, the group list and the pipeline templates have been tested with stand-ins only.
- No real run from an empty repository has finished yet.
- Iteration numbers are counted on each computer, so they can clash when work is moved.
- Packages are not signed.
- Several people on one server would need real sign-in, separate accounts and a new threat model.

The [risk assessment](m6/risk-assessment.md) says what these mean for using the tool.

## 20. Where to change what

| To change | Start here |
|---|---|
| A state or who may do something | `engine/src/state/transitions.ts` |
| Which gates can be skipped | `policy.yaml` |
| What agents are told | `guidelines/`, and `engine/src/live/runner.ts` for the prompts |
| How the scope is decided | `engine/src/engine/scope.ts` |
| Architecture options | `engine/src/architecture/catalogue.ts` |
| The first pipeline | `templates/gitlab-ci/`, `engine/src/live/pipeline.ts` |
| Verification rules | `engine/src/live/verification.ts`, `conformance.ts` |
| The Oracle test | `api/src/oracle.ts` |
| A route | `api/src/server.ts`, then `ui/src/api.ts` |
| The Visual Flow | `ui/src/flow.ts`, `ui/src/components/LiveFlow.tsx` |
| Simulated content | `engine/src/engine/simulation.ts` |

The reasons behind individual choices are in the [decision log](decisions/auto-adrs.md). Open [auto-adrs.html](decisions/auto-adrs.html) in a browser for a version in plain language with filters.
