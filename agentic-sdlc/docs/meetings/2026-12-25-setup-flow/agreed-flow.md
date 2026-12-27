# The agreed flow: from an idea to the start of the build

**25 December 2026. A proposal. Nothing is built, and the owner has not accepted it yet.** It comes from a [meeting between Claude and Codex](transcript.md), and you can click through it in the [prototype](../../prototypes/2026-12-25-agreed-flow/index.html). The interface as it is today can be tried in [this copy](../../prototypes/2026-12-25-current-interface/index.html).

## Two rules

1. **Read early what exists. Create late what is new.** Existing code and an existing schema are evidence, so they are read before the design. New projects are a result of the design, so they are made after the plan is approved.
2. **No build money before everything is ready.** What is missing is settled in one place, right before the build.

## Your questions

| Question | Today | Agreed |
|---|---|---|
| When is a workspace created? | Before the first iteration, in a step of its own | While you describe the work. You name the product, and that name is the workspace |
| When are GitLab projects created? | When you find the button on the workspace page. Nothing asks for it | In **Prepare**, after the plan is approved. You see the exact list and confirm it |
| Backend, frontend or both? | Asked before the requirements are read. Both are ticked if you set up GitLab first | The requirements propose it with a reason, and you confirm it at G1. Only those projects are made |
| When does the architect speak? | On the service: before the requirements, and again after them, so you may decide twice. Work on the page alone skips this. On the design: after the specification | The architect looks at the catalogue at the start and asks what is unclear. You decide **once**, at G1. On the design: as today |
| At which level is a setting? | Spread over Settings, Workspaces and the wizard. A file you write by hand holds the check commands and can name another code address than the GitLab project | See "Settings". No file |
| When is the schema bound? | Whenever you add it. Missed only at the checks, after the build was paid | An existing one before the design. For new data, no schema is needed for the build |
| What about an existing schema? | Its name is stored. The test signs in and looks whether tables may be created. Your tables are never read | Its structure is read, never its rows, and you approve what was found |

## The steps

| # | Step | Who acts | What happens | What comes into being |
|---|---|---|---|---|
| 1 | **Describe** | You | What do you want to build or change? For which product: one you have, or a new name. What exists already: nothing, code, a database, or both. The code can be a folder on this computer. A practice run or live. You can attach files | The workspace, if the name is new, and the iteration. Nothing outside this computer |
| 2 | **Start** | You | The page shows the limit for the analysis, and **Start paid analysis** allows it. Before that the engine checks only what thinking needs: Claude Code is signed in, there is money left, and the existing code or schema can be read. Searching the service catalogue is free. A practice run needs none of this and says **Start practice run** | Nothing |
| 3 | **What exists** · G0 | Agent, then you | Only with existing code or data. Both are read and you approve one baseline | The link to the code, and to the schema |
| 4 | **Requirements** · G1 | Agent, then you | Questions first, also those of the architect. Then one review with three things: the requirements, **what it needs** (backend, frontend, data, each with the requirement that causes it) and **where it belongs** (extend a service or make a new one). Each can be changed. Overruling the architect needs a reason | The parts are settled. The drawing loses the branches that are not needed |
| 5 | **Specification** · G2 | Agent, then you | As today | |
| 6 | **Architecture** · G3 | Architect, then you | As today. If the design finds that data is needed after all, you go back to step 4 with the correction filled in | |
| 7 | **Plan** · G4 | Agent, then you | The plan, the projects it will use or create, and the spending limit. The button says what follows: **Approve plan and start build**, or **Approve plan and prepare** when something is missing | |
| 8 | **Prepare** | You | Only what is missing. See below. If nothing is missing, you never see this step | The GitLab projects, the check commands, and where checks run |
| 9 | **Start build** | You | Shows the projects, the model and the money left. Only here if you were in Prepare | The build begins, in the branches that are needed |

After that it goes on as today: checks, G5, merge, release.

## Prepare

Three groups. What passes by itself is one line, such as "7 checks passed", which you can open. A row is shown only when it needs you, and it has one button.

| Group | Row | Button |
|---|---|---|
| Projects | GitLab server and group, the first time only | Choose the server and group |
| Projects | GitLab sign-in is missing | Show the command to run |
| Projects | Artifacts, backend or frontend project does not exist | Review and create, or use an existing one |
| Projects | Existing code is not on the GitLab server | Review and publish (see decision 3) |
| Database | Existing tables changed since you approved them | Review the changes |
| Checks | How is this project installed, built and tested? Proposed from the starter or from the code | Confirm the commands |
| Checks | Where do the checks run? | Choose: in a container (recommended) or on this computer |
| Checks | Docker is not running | Check again |

- You can close the page. What is done stays done, and you come back to the first open row.
- If the page closes while GitLab makes a project, the engine first looks whether it was made. It never makes it twice.
- If another iteration of the same product is making the same project, you wait for it and then share it.
- Settling the last row does **not** start the build. You press **Start build**.
- Both buttons that start a build check everything once more: projects, code, tables, checks and money. If something changed, the build does not start and the page shows what to decide again.

## Data, in three cases

| Case | What happens |
|---|---|
| **None** | Oracle is never mentioned. Today every backend needs it |
| **New** | The tests use a throwaway Oracle. The build needs no schema. The page says that a real schema is needed later, and that a database administrator creates it |
| **Existing** | 1. You give the schema and where its password is kept. 2. You answer: does another system use it? Yes, no, or I don't know. 3. The engine reads the structure: tables, columns and keys, and no rows. The migration history comes from the files in your code, and without them it is "unknown". 4. You approve that as the baseline. 5. The architect designs with it. 6. If the design changes a table that was there before, you approve that separately, by name |

**Never:** run a change against your schema while preparing or building, read its rows, or say "safe to migrate". A connection that works only means "connected".

## Settings

| Level | What | Where you change it |
|---|---|---|
| **This computer** | GitLab server, usual parent group, whether the tokens are stored, Oracle server, Claude Code, model and usual limits | Manage > Settings |
| **Product (workspace)** | Its GitLab group and projects, existing code, schema. For each project: how it is installed, built and tested, and where the checks run | Manage > Workspaces. Prepare and "What exists" change the same settings |
| **Iteration** | What it needs, which service, model and limits for this one | The iteration page |

You can fill all of this in beforehand. Nothing asks you to. The file written by hand is taken over once, and after that the page is the only place. If the address in the clone, the project and the settings are not the same, the work stops.

## When something changes

- **The requirements are corrected later.** Decisions and checks that depend on them open again. A project that exists already is kept, and one that was only planned is dropped.
- **The work belongs to another product.** You confirm the other product at G1. Its code, schema and services are looked at again, and what depends on them is approved again. Nothing that exists is deleted. If the first workspace is empty, you can remove it.
- **A second service in the same product.** It shares the backend project, in a folder of its own. You see this at G1, with the name of the folder, when a new service is recommended. If you need a separate project, the work stops there and not later.
- **A small change in a product that is set up.** The approved baseline is used again while it is still true, and there is no Prepare when every check passes. G4 then says **Approve plan and start build**.
- **Practice first.** Practice goes the whole way, and its Prepare shows what live would create. **Use this request for live work** starts a new iteration with your text and files. No decision or approval is taken over.

## Decisions for you

| # | Question | Our advice |
|---|---|---|
| 1 | You approved two looks by the architect at the service. We keep both looks but ask you to decide only once, at G1. Is that right? | Yes |
| 2 | One backend project per product, also with several services? | Yes for now. A project per service touches the plan, the checks, the merge and the releases |
| 3 | Should the first version be able to publish existing local code to a new GitLab project? | Later. Until then, the row says what to do by hand |
| 4 | Reading an existing schema needs a sign-in. The owner of the tables, or a separate user that can only read? | A separate user that can only read |

## What would have to change

The wizard (`NewIterationWizard.tsx`), the order of stages and a new Prepare stage (`engine/types.ts`, `engine.ts`, `flow.ts`), project addresses taken from the binding (`live/service.ts`), check commands on the page, reading Oracle's structure (`api/src/oracle.ts`), and the Oracle demand in `live/verification.ts` only when data is needed. This becomes part of the [roadmap plan](../../plans/2026-12-24-product-roadmap.md) once you accept the flow.
