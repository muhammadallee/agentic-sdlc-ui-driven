# How-to guide: set up, run and build a project

This guide takes you from a fresh copy of the code to a released project. You do not need to know how the tool works inside. For every option and file format, see the [reference](reference.md).

**What the tool does.** You describe what you want. AI agents write the requirements, design, plan and code. You approve each stage in a web page called Mission Control. The code reaches your GitLab as a merge request, and a person merges it.

**Where it stands today.** It is approved for sandbox use on your own PC, not for production. It has been run on Windows 10 only, never on Linux or macOS. See [what is not proven yet](#what-is-not-proven-yet).

| I want to | Go to |
|---|---|
| Install it | [Step 1](#step-1-install) |
| Look around for free | [Step 2](#step-2-try-it-for-free) |
| Build a real project | [Steps 3 to 8](#step-3-prepare-for-real-work) |
| Fix a bug or change an existing system | [Other kinds of work](#other-kinds-of-work) |
| Get unstuck | [When something stops](#when-something-stops) |
| Move, back up or upgrade | [Looking after it](#looking-after-it) |

Run every command from the `agentic-sdlc` folder.

## Step 1: Install

You need:

- Node.js 22.23 or a later 22 version
- pnpm 12
- git

```sh
git clone https://github.com/muhammadallee/agentic-sdlc-ui-driven.git
cd agentic-sdlc-ui-driven/agentic-sdlc
pnpm install --frozen-lockfile
node scripts/launch.mjs --check
```

The last command should print `{"ok":true,...}`. The first run also builds the web page, which takes a little longer.

## Step 2: Try it for free

```sh
node scripts/launch.mjs
```

A browser opens. If it does not, use the link in the terminal.

1. Press **New workspace** and name it. A workspace is one product.
2. Press **Start a new iteration**. An iteration is one piece of work, such as a feature or a bug fix.
3. Choose **Feature**, press **Continue**, give the work a title and write what you want. Keep **Simulated** selected.
4. Press **Create iteration**, then **Start**.
5. Answer the questions and approve each stage. The review opens by itself when something needs you. If you close it, the button on the page opens it again.

![The live flow, with a stage waiting for you](m7/evidence/screens/02-live-flow.png)

Nothing is sent to Claude, nothing costs money, and no code is written. It only shows you the flow.

**Finding your way.** The tabs on the left belong to the iteration you are looking at. The ones on the right cover everything.

| Page | What is there |
|---|---|
| **Live Flow** | Where the work is now, and what it needs from you |
| **Details**, Overview | What each agent did, the cost, your decisions |
| **Details**, Documents | Every document, with its versions. Read, compare, download, and review the one that is waiting |
| **Details**, Code | The changed files line by line, with links to edit them in GitLab |
| **Workspaces** | Your products, their iterations, GitLab projects and database schema |
| **Releases** | Releasing finished work |
| **Settings** | GitLab, Oracle and the defaults that every workspace shares |

The list of iterations is folded away on the live flow. The small arrow at the left edge opens it. What happened, step by step, is in the **Log** at the bottom.

**Export package**, at the top of an iteration, downloads its documents, its code and its state as one zip file. **Import package**, on the Workspaces page and above the list of iterations, puts the iteration back as it was. You do not need to create a workspace or an iteration first.

**Cancel iteration** asks first, and offers to export the package. Leave that ticked and you can import it later to go on from the same point.

The link works once. To sign in again, stop the command with Ctrl+C and start it again.

## Step 3: Prepare for real work

> **This costs money, and it runs code on your PC.** Start with a small feature, a throwaway repository and a GitLab sandbox group.

You also need [Claude Code](https://code.claude.com/docs), installed and signed in, and [uv](https://docs.astral.sh/uv/). Then install the pinned version of Spec Kit:

```sh
node scripts/setup-speckit.mjs
```

Stop Mission Control if it is running and start it with live work switched on:

```sh
node scripts/launch.mjs --live
```

By default, one agent run may spend $2 and one iteration $10. At the iteration limit it stops and asks you. You can change both in **Settings**.

## Step 4: Connect GitLab

Create two access tokens in GitLab. The tool uses the first for everyday work and the second only for releases. It never uses one in place of the other, so no release happens until you store the second.

Each token needs the `api`, `read_repository` and `write_repository` scopes, and its account must be a Maintainer or Owner of the group. In GitLab itself both tokens are equally powerful, so guard both. If one leaks, revoke it.

```sh
node scripts/gitlab-token.mjs https://gitlab.example.com
node scripts/gitlab-token.mjs https://gitlab.example.com --release
```

Paste each token when asked. It is hidden as you type and goes into your operating system's password store.

Tell Mission Control about GitLab once. Every workspace uses it:

1. Open **Settings > GitLab** and enter the GitLab address and the parent group, which must already exist.
2. Press **Save GitLab settings**, then **Check the connection**.

Then create the projects of each product:

1. Open **Workspaces**, choose the product and press **Set up GitLab**.
2. Check the product group and the project names. You can change them.
3. Press **Preview** and read what will be created.
4. Press **Confirm and create**.

For a product group called `links`, the suggested names are `links-web` (frontend), `links-api` (backend) and `agentic-sdlc` (the records of the work).

**If your projects were made by an earlier version**, GitLab shows a long code next to their names. It is in the description, not the name. Press **Check the setup** on the workspace page and confirm, and it is replaced by a readable line.

A project that already exists under that name is connected and its settings are left alone. If you do not need a backend, leave `links-api` unused.

**Add a pipeline to each project.** Add a `.gitlab-ci.yml` through a merge request. Agents are not allowed to write this file. After a merge, the tool waits for a successful pipeline, so a project without one cannot finish.

## Step 5: Tell the tool how to check your code

Create this file. Copy each `remote` from **Clone with HTTPS** on the GitLab project. The workspace ID is printed by `node cli/src/dc.ts status <iteration> --json` as `workspace_id`:

`runtime/mission-control/config/workspaces/<workspace id>.json`

```json
{
  "repositories": {
    "frontend": {
      "remote": "https://gitlab.example.com/acme/links/links-web.git",
      "base": "main",
      "quick_checks": [["npm", "ci", "--ignore-scripts"], ["npm", "run", "lint"], ["npm", "run", "typecheck"]],
      "checks": [["npm", "ci"], ["npm", "run", "lint"], ["npm", "run", "typecheck"], ["npm", "run", "build"]],
      "container": { "runtime": "docker", "image": "node:22", "network": "bridge" }
    }
  }
}
```

- `checks` decide whether the work passes. Add your tests here: the tool can only be as strict as these commands. Browser tests also need a browser in the image.
- `quick_checks` are cheap checks. When one fails, the agent gets a chance to repair its work straight away.
- `container` keeps the code away from your files. Without it, the commands run on your PC as you, and only a repository you fully trust should be used that way.
- Never put a token in `remote`. The tool refuses it.

**If you have a backend**, add it next to the frontend, and add a command that proves Oracle can be reached:

```json
{
  "repositories": {
    "backend": {
      "remote": "https://gitlab.example.com/acme/links/links-api.git",
      "base": "main",
      "checks": [["./mvnw", "-B", "verify"]],
      "timeout_minutes": 40
    }
  },
  "oracle_check": ["node", "C:/checks/oracle-check.mjs"]
}
```

You write the Oracle command yourself. It must exit with code 0 when the database is ready. Keep the password inside your own command or its secure store, because Mission Control never handles it.

Then describe the database. The server is shared, and each workspace has its own schema and credential:

1. Open **Settings > Oracle database**, enter the service name, version and environment, and save.
2. Open **Workspaces**, choose the product and press **Add the schema**. Enter the schema and where the password is kept. That is a pointer such as `os-keychain:links-test`, never the password.
3. Press **Save database**, then **Run the Oracle check**. The card must say **Ready** before backend work can be verified.

The description is a label for people. Your command decides what is really tested, so make sure both mean the same database.

## Step 6: Generate the project

1. Open **Workspaces**, choose the product and press **Start a new iteration**.
2. Choose **Feature** and describe what you want. Say who uses it, what they can do and what is out of scope. Small and specific works best.
3. Choose **Live**, check the spending limit, and press **Create iteration**.
4. Press **Start**.

You are asked to decide at these points:

| Point | What you see | What to check |
|---|---|---|
| G1 Requirements | What will be built | Is this what you meant? Is anything extra? |
| Questions | Things the agents could not decide | Answer each one, or choose **Defer as blocker** |
| G2 Specification | The detailed behaviour | Are errors and limits covered? |
| Architecture choice | Options with reasons | Pick one for the frontend and backend |
| G3 Architecture | The design | Cannot be skipped |
| G4 Planning | The tasks, and which files each may change | Is the work split sensibly? Are the libraries acceptable? |
| G5 Final | The code changes and check results | Read the code. Cannot be skipped |

At each one, choose **Approve**, or **Request fix** and say what to change. The document stays next to your comment while you write it.

![A review, with the document on the left and your decision on the right](m7/evidence/screens/03-review.png)

**Starting from an empty repository.** For a frontend, the plan can include a starter project made from the built-in React template. You approve it at G4, with every library version listed. There is no built-in starter for a backend: put a minimal Maven project with its wrapper in the repository first.

## Step 7: Merge

After G5 the tool pushes the code and opens a merge request.

1. Open the link and review it as you would a new colleague's work.
2. Merge it in GitLab.
3. Return to Mission Control and press **Blocker resolved, continue**.

If the feature has both a frontend and a backend, merge both.

## Step 8: Release

First say which pipeline jobs must pass. Create this file with your own job names:

`runtime/mission-control/config/releases/<workspace id>.json`

```json
{
  "jobs": {
    "frontend": ["test"],
    "backend": ["test"],
    "orchestration": ["integration", "security"]
  }
}
```

List jobs for every project that can change. Always include `orchestration`, because each release adds its documents there. A project that did not change since the last release is not checked.

1. Open **Releases** and press **Review the next release**.
2. Check what is included. Any commit that did not come from an approved iteration must be accepted by name.
3. Authorize the release.
4. Merge the release documents when it asks you to.

The tool checks every pipeline, creates the version tags and publishes the release. You do not press anything else unless it stops.

## Other kinds of work

**Fix a bug.** Choose **Defect fix** and give the bug's ID, how to reproduce it and what should happen. At G1 you can leave out the design stages that the assessment says are unaffected.

**Change an existing system.** Choose **Brownfield**. Agents first read the code without changing it. You approve their description of the current system (G0) before anything is planned.

**Connect an existing GitLab project.** The setup form finds it if you enter its name and it is inside the product group (see [Step 4](#step-4-connect-gitlab)). Move the project first if it is somewhere else. The tool never changes its settings; it lists what you may want to change yourself. For the first release, `master` must point to your approved starting version.

**Use the terminal instead.** Most actions are also available as commands:

```sh
node cli/src/dc.ts --help
node cli/src/dc.ts status
```

## When something stops

Stopping is normal. The tool prefers to ask rather than guess. Read the message on the iteration or release first.

| What you see | What to do |
|---|---|
| "to be merged" | Merge it in GitLab, then press **Blocker resolved, continue** |
| "the pipeline … is running" | Wait for the pipeline, then continue |
| A question or "analysis found problems" | Type your decision under the answer box, then continue. The agents receive it |
| Spending limit reached | Open **Details**. Raise the limit or cancel |
| Manual fix required | Follow [Fix the code yourself](#fix-the-code-yourself) |
| Re-approval needed | An approved document or guideline changed. Read the change and approve again |
| No checks are configured | Add `checks` for that repository (Step 5) |
| Oracle is not ready | Check `oracle_check` and run it again |
| Release: a commit did not come from an iteration | Find out what it is. Accept it by name, or remove it from `main` |
| Release: tag protection is too loose | In GitLab, open **Settings > Repository > Protected tags** and restrict `v*` to Maintainers. Then unblock or resume the release |
| Release: some tags created (`PARTIAL_TAG`) | Fix the cause and press **Create the remaining tags**. **Never delete the tags that exist** |
| Release: publishing incomplete (`PARTIAL_PUBLISH`) | Press **Finish publishing** |
| Release: `release-manifest.json` is missing | Restore that file in the orchestration project's package registry |
| "being worked on from …" | Another computer holds the workspace. See [Move work to another computer](#move-work-to-another-computer) |
| "already running for …" | Mission Control is already open for this data folder. Stop the other one |

### Fix the code yourself

When the agents run out of attempts, you can finish the work:

1. Press **Publish the branch to GitLab**, if the branch is not there yet.
2. Press **Fix it in the Web IDE**, or open a single file from its link. Edit it in GitLab and commit.
3. Press **Bring in the commits and verify**.

You can also clone the folder shown on the screen, push your fix to the same branch and press **I pushed a fix, verify it**. Either way, all checks run again.

## Looking after it

### Move work to another computer

1. On the old computer, pause the iteration. Wait for running agents to stop, and finish or cancel any open release.
2. Open **Details** and choose **Hand off to another computer**. A zip downloads.
3. On the new computer, do [Step 1](#step-1-install) and [Step 3](#step-3-prepare-for-real-work), store the GitLab tokens, and copy the workspace file and the release file. Start with `--live` on both computers.
4. On the **Workspaces** page, choose **Import package** and pick the zip.
5. Enter the shared settings on the new computer too. For a backend, add the schema on the workspace page and run the Oracle check again. The package carries neither.

Only the owner can import. **Import packages only from people you trust**: a package carries approvals and is not signed.

Use one computer at a time for each workspace. Iteration numbers are counted separately on each computer, so two can clash.

**If the old computer is lost**, it still holds the workspace lock. Make sure that computer can no longer run the tool. Then delete the branch `agentic-lease/<workspace id>` in the backend repository, or in the frontend repository if there is no backend.

### Back up

Stop Mission Control, then copy the `runtime/mission-control` folder. That is everything except your tokens.

### Upgrade

```sh
git pull
pnpm install --frozen-lockfile
pnpm --filter @agentic-sdlc/ui build
node scripts/launch.mjs --check
```

Stop Mission Control and take a backup first.

## What is not proven yet

- It has never run against a self-hosted GitLab 16.8 or an Oracle 19c database, which are the intended targets.
- A run that started from an empty repository cost about $13 and did not finish. Its faults were fixed, but the full run has not been repeated.
- Without a container, checks run generated code on your PC.
- GitLab Free cannot stop a Maintainer from merging around the process.

The [risk assessment](m6/risk-assessment.md) has the details, and the [decision list](decisions/auto-adrs.html) shows the choices made for you. Open that page in a browser.
