# How-to guide: set up, run and build a project

This guide takes you from a fresh copy of the code to a released project. You do not need to know how the tool works inside. For every option and file format, see the [reference](reference.md). For how it is built, see the [software design](software-design.md).

**What the tool does.** You describe what you want. AI agents write the requirements, design, plan and code. You approve each stage in a web page. The code reaches your GitLab as a merge request, and a person merges it.

**Where it stands today.** It is approved for sandbox use on your own PC, not for production. It has been run on Windows 10 only, never on Linux or macOS. See [what is not proven yet](#what-is-not-proven-yet).

| I want to | Go to |
|---|---|
| Install it | [Step 1](#step-1-install) |
| Look around for free | [Step 2](#step-2-try-it-for-free) |
| Build a real project | [Steps 3 to 8](#step-3-prepare-for-real-work) |
| Change a system you already have | [Change an existing system](#change-an-existing-system) |
| Fix a bug | [Other kinds of work](#other-kinds-of-work) |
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

1. Press **Describe it**. An iteration is one piece of work, such as a feature or a bug fix.
2. Name the new product. It gets a workspace of its own, which holds all its iterations.
3. Choose **Feature** and keep **Simulated** selected. Press **Continue**, give the work a title and write what you want.
4. Press **Create iteration**, then **Start practice run**.
5. Answer the questions and approve each stage. The review opens by itself when something needs you. If you close it, the button on the page opens it again.

![The Visual Flow, with a stage waiting for you](images/visual-flow.png)

Nothing is sent to Claude and nothing costs money. The artifacts are examples made from your own words. At the end there is a small working example too, with tests and a `.gitlab-ci.yml`. You can read it under **Details**, Code, or get the files with **Export package**. To see its pipeline run, put the files of one part in an empty GitLab project.

**Finding your way.** The tabs on the left belong to the iteration you are looking at. **Manage**, at the top right, holds the pages that cover everything: **Workspaces**, **Services**, **Releases** and **Settings**.

| Page | What is there |
|---|---|
| **Visual Flow** | Where the work is now, and what it needs from you |
| **Details**, Overview | What each agent did, the cost, your decisions, and the artifacts of the current stage |
| **Details**, Artifacts | The artifacts of every stage, each with a short summary, and the files Spec Kit wrote in a live run. In a review, a green tick marks what an earlier review approved |
| **Details**, Code | The changed files line by line, with links to edit them in GitLab |
| **Workspaces** | Your products, their iterations, existing source, GitLab projects and database schema |
| **Services** | Every service that exists, with its API contract |
| **Releases** | Releasing finished work |
| **Settings** | GitLab, Oracle and the defaults that every workspace shares |

An artifact is a document an agent wrote, such as the requirements or the design. Press **View artifact** to open it. **Formatted** is easy to read and **Raw** is the file as it is. You can copy it, download it, and compare it with the version before.

![An artifact, opened from its summary](images/artifact.png)

The list of iterations is grouped by what each one needs. Completed and canceled ones are folded away. Hover over an iteration to see what it is about and where it stands. On the Visual Flow the whole list is folded, and the small arrow at the left edge opens it. What happened, step by step, is in the **Log** at the bottom.

**More actions**, at the top right of an iteration, holds **Pause**, **Export package** and **Cancel iteration**.

**Tell me when I am needed**, under **Settings > About you**, lets your browser show a notice such as "I-0003 needs you". It works while the page is open in a tab you are not looking at. The number in the title of the tab counts the iterations that need you, with or without notices.

**Export package** downloads its artifacts, its code and its state as one zip file. **Import package**, on the Workspaces page and above the list of iterations, puts the iteration back as it was. You do not need to create a workspace or an iteration first.

**Cancel iteration** asks first, and offers to export the package. Leave that ticked and you can import it later to go on from the same point.

The link works once. To sign in again, stop the command with Ctrl+C and start it again.

## Step 3: Prepare for real work

> **This costs money, and it runs code on your PC.** Start with a small feature, a throwaway repository and a GitLab sandbox group.

You also need [Claude Code](https://code.claude.com/docs), installed and signed in, and [uv](https://docs.astral.sh/uv/). Then install the pinned version of Spec Kit:

```sh
node scripts/setup-speckit.mjs
```

Stop the service if it is running (Ctrl+C in its terminal) and start it with live work switched on:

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

Describe GitLab once. Every workspace uses it:

1. Press **Manage** at the top right and open **Settings > GitLab**. Enter the GitLab address, and choose the parent group from the list. The list shows the groups your token can see. If yours is missing, press **Type it instead**.
2. Press **Save GitLab settings**, then **Check the connection**.

Then create the projects of each product:

1. Open **Workspaces**, choose the product and press **Set up GitLab**.
2. Check the parent group, the product group and the project names. You can change them.
3. Under **Parts of this product**, untick what the product does not have. A product without a user interface gets no frontend project, and one without an API gets no backend project. You can add the missing part later.
4. Press **Preview** and read what will be created.
5. Press **Confirm and create**.

For a product group called `links`, the suggested names are `links-web` (frontend), `links-api` (backend) and `agentic-sdlc` (the records of the work).

**If your projects were made by an earlier version**, GitLab shows a long code next to their names. It is in the description, not the name. Press **Check the setup** on the workspace page and confirm, and it is replaced by a readable line.

A project that already exists under that name is connected and its settings are left alone. If you chose existing source for the workspace, its own GitLab project is connected and no new one is made for that part.

**The pipeline.** After a merge, the tool waits for a pipeline that passes. If a repository has no `.gitlab-ci.yml`, the tool adds one with your code. It fills in a template for Node, Maven or Gradle with the version and scripts your project uses, and you read it at G5 like any other file. Agents may not write it. A file you already have is never changed. To change what new projects get, edit `templates/gitlab-ci/`. For other build tools, add the file yourself.

## Step 5: Tell the tool how to check your code

You can do this now, or wait: a live iteration asks for whatever is missing before its build starts.

1. Open **Workspaces**, choose the product and find **Checks**.
2. Press **Set** beside Frontend or Backend. The form already holds a suggestion, taken from your code or from the starter project.
3. Under **Install commands**, enter what downloads the libraries, such as `npm ci --ignore-scripts`. One command per line.
4. Under **Check commands**, enter what has to pass. Add your tests here: the tool can only be as strict as these commands.
5. Choose where they run:
   - **In a container** keeps the code that agents wrote away from your files. Only the install commands can use the network. Docker or Podman has to be running, and the image needs everything the checks use. Browser tests also need a browser in the image.
   - **Directly on this computer** runs the commands as you. Only an owner can choose it. Use it when the tests start containers themselves, as Oracle tests do.
6. Press **Save**.

The answer belongs to one repository address. If the address changes, you are asked again.

**If you already have a file** at `runtime/mission-control/config/workspaces/<workspace id>.json`, it still works. A file that names a container counts as your answer. Once you save on the page, the page decides the commands and the place. The file is still needed for a few rarer settings, such as a time limit or quick checks. See the [reference](reference.md#workspace-file). Never put a token in it.

**Connect Oracle.** The server is shared, and each workspace has its own schema and password:

1. Open **Settings > Oracle database** and enter the database URL, such as `db.example.com:1521/FREEPDB1`. An address that starts with `jdbc:oracle:thin:@` works too. Add the service name, version and environment, and save.
2. Store the password of the schema on this computer. You choose the name, here `links-test`:

   ```sh
   node scripts/oracle-password.mjs links-test
   ```

3. Open **Workspaces**, choose the product and press **Add the schema**. Enter the schema, and `os-keychain:links-test` as the place of the password.
4. Press **Save database**, then **Test the connection**.

The test signs in as that schema and asks the database one question. You need no Oracle client, no command and no test query. If it fails, the card says why in plain words. It must say **Ready** before work on data that exists already can be built. Work with new data, or with none, needs no schema here.

If you have a database user that may only read, enter it under **User that signs in** and store its password instead.

If your passwords are in a vault, name your own command as `oracle_check` in the workspace file. It replaces the built-in test. See the [reference](reference.md#workspace-file).

## Step 6: Generate the project

1. Open **Workspaces**, choose the product and press **Start a new iteration**. For a product that is not in the list yet, choose **A new product** under **Product** and give it a name. Its workspace is made with the iteration.
2. Choose **Feature** and **Live**. If you know which service it is about, choose that too. Then press **Continue**.
3. Describe what you want, or choose a text file. Say who uses it, what they can do and what is out of scope. Small and specific works best. Then press **Create iteration**.
4. Press **Start paid analysis**. The page says at which amount the work stops. If Claude Code is not signed in on this computer, nothing starts and the page says what to run. A practice run says **Start practice run** and costs nothing.

You are asked to decide at these points:

| Point | What you see | What to check |
|---|---|---|
| G1 Requirements | Three things in one review: what will be built, what it needs (a backend, a frontend, data), and which service it belongs in | Is this what you meant? Press **Change what it needs** if a part is missing or not wanted. Press **Choose differently** if another service should own the work, and say why |
| Questions | Things the agents could not decide | Answer each one, or choose **Defer as blocker** |
| G2 Specification | The detailed behaviour | Are errors and limits covered? |
| Questions about the architecture | At most three, and only if an answer would change the recommendation. Each option says what it changes | Answer them. The architect then looks once more and cannot ask again |
| Architecture choice | What is recommended for each part, why, and one drawback | Press **Use this architecture**. **Choose differently** shows the other options and asks for a reason |
| G3 Architecture | The design | Cannot be skipped |
| G4 Planning | The tasks, which files each may change, and in a live run the research, data model, quickstart and contracts | Is the work split sensibly? Are the libraries acceptable? |
| G5 Final | The result of each requirement, the built page, and the code changes | Choose **Open the page** and try it, then read the code. Cannot be skipped |

At each one, choose **Approve**, or **Request fix** and say what to change. The artifact stays next to your comment while you write it.

![A review, with the artifact on the left and your decision on the right](images/review.png)

**Only a backend, or only a frontend.** The agents decide from your requirements which parts are needed. For an API without a user interface there is no frontend to choose an architecture for, plan or build, and the other way round. If the requirements do not make it clear, both are built, so say it: "There is no user interface." You can also decide yourself with **What it needs** when you create the iteration. The first artifact you approve says what will be built.

**When the data exists already.** The requirements say whether data is kept, and whether it is there already. If it is, the work stops after G1 and asks you to look at the tables:

1. Add the schema if the workspace has none. Under **User that signs in**, name a user that may only read, if you have one.
2. Say whether another system uses the schema. **I don't know** is a fair answer.
3. Press **Read the tables**. This reads the names of tables and columns, their types and the keys. It reads no rows and changes nothing.
4. Look at the list and press **Approve these tables**. The design starts from them.

If the design changes one of these tables, G3 lists it by name and you approve each one separately. The change is written and tested here, but never run against your database: hand it to your database administrator. Before the build the tables are read once more. If somebody changed them meanwhile, you see what changed. You then approve them as they are, or have the design made again.

**Starting from an empty repository.** For a frontend, the plan can include a starter project made from the built-in React template. You approve it at G4, with every library version listed. There is no built-in starter for a backend: put a minimal Maven project with its wrapper in the repository first.

**Before the build.** Nothing is spent on writing code until everything it needs is there. When you approve the plan at G4, the button says what happens next. **Approve plan and start build** means that nothing is missing. After **Approve plan and prepare** you see a short list under the drawing: the GitLab projects, the checks and the database, but only what is missing. Each line has one button. When the list is done, press **Start build**. It never starts by itself, and everything is looked at once more before it begins.

## Step 7: Merge

After G5 the tool pushes the code and opens a merge request.

1. Open the link and review it as you would a new colleague's work.
2. Merge it in GitLab.
3. Return to the page and press **Blocker resolved, continue**.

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

## Change an existing system

If the service is already in the list on the **Services** page, start a new iteration as usual. Choose the service under **Service it is about**, or leave that to the architect.

If it is not in the list yet, point to its code:

1. Clone the project from GitLab to this computer, if you have not done so. Any folder will do.
2. Start a new iteration. Under **Service it is about, if you know it**, choose **Existing code that is not listed**.
3. Under **Existing source**, enter the folder of the clone, such as `D:\work\shop-api`, and press **Use this source**. The page shows what it found. Add a second folder if the frontend is in another project.
4. Continue as in [Step 6](#step-6-generate-the-project).

**Your folder is only read.** The tool looks there to learn which GitLab project it belongs to and what it holds. It then makes its own copy of that project from GitLab and works on a new branch there. So changes you have not pushed are not included, and the page warns you about them.

A project belongs to one workspace. If another workspace uses it already, the page says which one, and you start the work there.

What happens next:

- The architect compares your request with the services that exist and says whether to extend one or build a new one. You decide. Give a reason if you decide otherwise. See [Service catalogue](reference.md#service-catalogue).
- Agents read the code and describe the system as it is today. You approve that description (G0) before the change is planned.
- A new microservice gets its own folder, `services/<name>`, in the backend repository. No extra GitLab project is made for it.
- The result is a merge request in your existing GitLab project.

You can also set the folder once on the **Workspaces** page with **Point to existing source**. **Set up GitLab** then connects the existing project. You choose the parent group for the `agentic-sdlc` project, which keeps the records, from a list.

The tool builds for Oracle only. If your existing backend uses another database, you have to name the approved plan for moving to Oracle when you approve G0.

## Other kinds of work

**Fix a bug.** Choose **Fix**, and the service that has the bug if you know it. Give the bug's ID, how to reproduce it and what should happen. At G1 you can leave out the design stages that the assessment says are unaffected.

**Connect an existing GitLab project.** Choose its clone as existing source, as described above. The project can stay in the group it is in. Without a clone, the setup form finds it by name if it is inside the product group. The tool never changes its settings; it lists what you may want to change yourself. For the first release, `master` must point to your approved starting version.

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
| Re-approval needed | An approved artifact or guideline changed. Read the change and approve again |
| No checks are configured | Add `checks` for that repository (Step 5) |
| Oracle is not ready | Read the message on the workspace page, correct the settings and press **Test the connection** |
| The repository has no `.gitlab-ci.yml` and none was added | The build tool was not recognised. Add the file yourself through a merge request |
| Release: a commit did not come from an iteration | Find out what it is. Accept it by name, or remove it from `main` |
| Release: tag protection is too loose | In GitLab, open **Settings > Repository > Protected tags** and restrict `v*` to Maintainers. Then unblock or resume the release |
| Release: some tags created (`PARTIAL_TAG`) | Fix the cause and press **Create the remaining tags**. **Never delete the tags that exist** |
| Release: publishing incomplete (`PARTIAL_PUBLISH`) | Press **Finish publishing** |
| Release: `release-manifest.json` is missing | Restore that file in the orchestration project's package registry |
| "being worked on from …" | Another computer holds the workspace. See [Move work to another computer](#move-work-to-another-computer) |
| "already running for …" | The service is already running for this data folder. Stop the other one |

### When the same failure comes back

If a pass fails on everything an earlier pass failed on, another one would probably spend money on the same mistake. The iteration stops and names both passes. Write under **Your answer** what the agents should do differently and press **Blocker resolved, continue**, or cancel. A pass that leaves fewer failures than before counts as progress and goes on.

### What a run cost

`dc record <iteration>` prints what it cost, how long it worked and how long it waited for you. It has four lines at the end for your own notes. **Time and cost** in Details shows the same work stage by stage.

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
5. Enter the shared settings on the new computer too. For a backend, store the schema's password, add the schema on the workspace page and test the connection again. The package carries neither.

Only the owner can import. **Import packages only from people you trust**: a package carries approvals and is not signed.

Use one computer at a time for each workspace. Iteration numbers are counted separately on each computer, so two can clash.

**If the old computer is lost**, it still holds the workspace lock. Make sure that computer can no longer run the tool. Then delete the branch `agentic-lease/<workspace id>` in the backend repository, or in the frontend repository if there is no backend.

### Back up

Stop the service, then copy the `runtime/mission-control` folder. That is everything except your tokens.

### Upgrade

```sh
git pull
pnpm install --frozen-lockfile
pnpm --filter @agentic-sdlc/ui build
node scripts/launch.mjs --check
```

Stop the service and take a backup first.

## What is not proven yet

- It has never run against a self-hosted GitLab 16.8 or an Oracle 19c database, which are the intended targets.
- A run that started from an empty repository cost about $13 and did not finish. Its faults were fixed, but the full run has not been repeated.
- Reading the tables of an existing schema was tested with a stand-in, not yet with a real database.
- The Oracle test, existing source, the group list and the pipeline templates were tested with stand-ins, not yet with a real database or GitLab server.
- Without a container, checks run generated code on your PC.
- GitLab Free cannot stop a Maintainer from merging around the process.

The [risk assessment](m6/risk-assessment.md) has the details, and the [decision list](decisions/auto-adrs.html) shows the choices made for you. Open that page in a browser.
