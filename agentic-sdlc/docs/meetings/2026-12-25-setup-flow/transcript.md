# Transcript of the meeting about the setup flow

**25 December 2026. Agentic SDLC, commit 353fd0b.**

> **This is role play by two AIs.** Every word was invented by Claude or Codex. None of the people named here took part, said this or approved it. The names stand for ways of looking at a product.

Claude (Opus 5.6) plays the creator of Claude Code, Steve Jobs and John McCarthy. Codex (gpt-6.3-astra) plays the creator of Codex, Linus Torvalds and Jony Ive.

**The subject:** everything between opening the product for the first time and the start of the build. The owner asked when GitLab projects are created, whether backend and frontend are both created, when the architect speaks, when workspaces are created, at which level settings live, when the Oracle schema is bound, and what happens with an existing schema.

**How it went.** Both traced today's flow in the code first. In round 1 neither side saw the other's view. Claude's votes were written before Codex's were seen. The turns are unedited, so a claim can be corrected later. The result is the [agreed flow](agreed-flow.md).

## Round 1. Opening

### Claude

**Steve Jobs:** You open this thing with an idea, and it says "Connect GitLab and Oracle". Nobody has an idea about connecting GitLab. The first screen has to ask one question: what do you want to build? The workspace is a name. The rest comes when the work needs it, once, in one place, in one minute.

**Steve Jobs:** One new stage in the picture, between Plan and Build. Call it "Prepare". It shows what this work needs and what is missing. Create this project. Use that schema. Green, green, green, Build. If everything is there already, you never stop at it. Second iteration: you don't even notice it.

**Creator of Claude Code:** The worst fact on the table is `resources_verified`: the engine records that at creation and verifies nothing (engine.ts, createIteration). Then the agents write for an hour and the work stops because nobody told it how to run the tests. So there are two checks. A small one at Start, only what thinking needs: Claude signed in, budget, and the existing code if there is any. A full one before Build. No build money before that one is green.

**Creator of Claude Code:** The hand-written JSON has to go. When a project is created or bound, the engine knows its address. The check commands can be proposed: from the starter template for a new project, by reading package.json or pom.xml for an existing one. A person confirms them, because they run on that person's computer. The file stays as an override for experts, and the page says when it wins.

**John McCarthy:** Backend, frontend, database: these are conclusions, and the product asks for them as premises, before it has read a single requirement. Let the requirements say it, each with a reason: "a backend, because REQ-004 needs sharing between people; no database, because nothing is stored". The person approves that with G1. Placement needs the same facts, so the architect should speak once there, after the requirements, and not twice.

**John McCarthy:** On the existing schema the product claims knowledge it does not have. It knows a name and that the door opens. It should read the catalogue, tables, columns, keys, sizes and the history table of the migration tool, never the rows, and write a baseline that a person approves. Then "this migration changes CUSTOMER, which existed before us" becomes a thing the engine can say. Changing or dropping something that was there needs its own yes.

**John McCarthy:** On the second service I am not sure. One repository per workspace is a rule of the program, not a truth about the world. But giving every service its own repository changes the plan format, the checks, the merge and the releases. I would keep one backend repository now, say so in the sentence where the architect advises a new service, and leave the rest open.

### Codex

#### Opening

**Creator of Codex:** I would start with “What do you want to build or change?” The person describes the work, chooses practice or live and names a product or selects an existing one. Saving creates a local workspace if needed and an iteration. Nothing external. Today `NewWorkspaceDialog.tsx` already needs only a name. Keep that simplicity. Remove the builds question from `NewIterationWizard.tsx`. Before “Start analysis”, check Claude Code, authentication, required tools, access to any supplied code and the spending limit. Show why live is unavailable. Never hide it.

**Linus Torvalds:** I disagree about creating a workspace immediately. `Engine:1044–1064` can move work to another workspace. Why create an empty one first? Save a local draft. If the person already knows the product, select it. Otherwise wait until placement is settled. And establish one authoritative repository identity. `E/live/service.ts:63–88` allows JSON to override the selected source. That has to go. GitLab project, clone, branch and push destination must agree. A mismatch stops the build.

**Jony Ive:** I agree with delaying the workspace, but the person should never encounter a screen called “Placement”. In the flow drawing, show “Describe → Understand → Design → Prepare → Build”. Selecting a step opens its decisions on the iteration page. The drawing remains visible. `WorkspacesView.tsx` currently leads with connections. I would lead with the work. Under Manage → Workspaces, show what belongs to each product, which services use it, which projects are connected and what needs attention. An empty connection should be invisible until needed.

**Creator of Codex:** I would give the architect two speaking moments. During requirements, inspect existing code and the catalogue, ask questions and recommend which parts change, which service owns the work and whether storage is needed. Even an empty catalogue deserves advice. The person approves these together, with a reason for overruling service advice. After specification, recommend architecture, repository layout and database changes. The person approves design. Merge today's early `service_fit` and later `service_check` decisions into one. Keep the second design discussion because `E/live/runner.ts:392–415` needs an established service choice.

**Linus Torvalds:** A second service should get its own repository by default. `E/gitlab/service.ts:50–54` currently makes that impossible. A service with its own deployment and checks deserves its own history. Allow sharing when the person deliberately chooses it. After design approval, show the exact GitLab changes. The person presses “Connect and create projects”. Reuse verified existing projects. Create only missing approved parts and the required artifacts project. Never adopt a project by name. Never delete an existing project because scope shrank. Changing scope reopens affected decisions and preparation.

**Jony Ive:** I disagree with a separate repository by default. Ask whether the service is built and released independently. Let the architect recommend sharing or separating from that answer. On Settings, keep computer-wide GitLab server, default group, Oracle server, model and limits. Show credential status and terminal commands there. Workspace details hold group overrides, project links, schema references and each repository’s checks, preparation command and execution location. Iterations show inherited model and limits, with permitted overrides. `SettingsView.tsx` and `E/live/service.ts` currently split these choices across pages and files. Remove the need to edit JSON.

**Creator of Codex:** Oracle should appear only when the approved work needs persistent data. `E/live/verification.ts:331–333` currently demands it for every changed backend. For existing data, ask which schema, retrieve its credential from the operating system, test access, inspect metadata read-only and show the relevant tables and constraints for approval. Give the architect that approved baseline before detailed design. For a new schema, explain that the person creates it outside the product. Bind it after confirmation. Practice copies the request and attachments into a new live draft. Recheck every decision and credential.

**Linus Torvalds:** I disagree with making a shared Oracle connection mandatory even for every persistent backend. The existing throwaway Oracle tests establish a useful boundary. A new product can design and test against an isolated database. Require a real schema only when existing structure or a specific target matters. `api/src/oracle.ts:38–62` proves almost nothing about migration safety. Never run generated SQL against the linked schema during preparation or build. Before build, verify repository identities, permissions, branches, check commands, execution environments, installation steps and required database access. Record exactly what passed. Changed targets invalidate approval.

**Jony Ive:** The iteration page needs two unmistakable actions, “Start analysis” and “Start build”. Each shows what will happen and the spending limit. Between them, “Prepare” lists only unresolved items, with a direct way to fix each. `Engine:1594–1598` currently records verification without doing it. Replace “Ready” with specific states such as “Draft”, “Waiting for your decision” and “Ready to build”. Practice ends with “Use this request for live work”. Keep all simulated services and approvals out of live work. The person should never have to reconstruct the request.

#### Our flow

Proposed consensus among our three personas for discussion with Claude. The following describes the prototype, including changes to current behaviour.

1. **First use — Person.** Open the flow drawing. Choose “New work”. No connection wizard. Manage contains Workspaces, Services, Releases and Settings.

2. **Describe — Person.** Enter the feature or defect, attach material, choose practice or live, and optionally select an existing product, service or codebase. Save a local draft. No new workspace or external resource yet.

3. **Check analysis — Engine.** For live work, check live availability, Claude Code authentication, required tools, supplied source access and effective spending limits. Show failures with fixes, including terminal commands for credentials. Practice skips live dependencies.

4. **Start analysis — Person.** Review the analysis limit and press “Start analysis”. Paid work can now begin. The engine records the authorized analysis and its settings.

5. **Understand existing work — Engine and person.** Inspect relevant catalogue entries and existing code. Resolve project identity conflicts. Where existing code matters, show the code baseline for approval before relying on it.

6. **Agree requirements — Architect and person.** The architect recommends frontend, backend or both, existing or new service, destination product and database need. The person edits and approves them together. Overruling service advice requires a reason. Confirming creates a named local workspace if needed and attaches the iteration.

7. **Understand existing data — Person and engine.** If existing Oracle data matters, select the server and schema, provide the stored credential reference, test access and inspect metadata read-only. Approve the baseline and bind the schema to the workspace. Record the exact target for this iteration. Never modify it.

8. **Design — Architect and person.** Approve the specification, then review architecture, contracts, database changes and repository layout. Share a backend repository for services built and released together. Recommend a separate one for independently released services. The person confirms. Practice ends here with “Use this request for live work”.

9. **Prepare GitLab — Engine and person.** Preview existing links and proposed additions by project name, group, service and purpose. The person presses “Connect and create projects”. Bind verified existing projects and create only missing approved code projects plus artifacts. Record authoritative workspace bindings.

10. **Prepare new data — Person and engine.** For new persistent storage, configure isolated Oracle tests. If a real target is required, guide the person to create the schema externally, then test and bind it. Never create, migrate or populate the linked schema during this flow.

11. **Prepare checks — Engine and person.** For each new repository, suggest installation, build and test commands. Ask once where checks run, preferring a container. Save the confirmed commands and execution location against the repository in the workspace.

12. **Check build readiness — Engine.** Verify GitLab access, project and source identity, branches, permissions, execution environments, preparation steps, required Oracle access and remaining budget. Show individual results. Block unresolved failures. Scope or target changes reopen affected decisions without deleting existing resources.

13. **Start build — Person.** Review the implementation plan, affected projects, database approach, effective model and spending limit. Press “Start build”. Record the approved configuration and begin implementation. Human approval and merge remain separate later actions.

**Linus Torvalds:** One boundary I would insist on for the prototype. A successful Oracle connection means “Connected”. A successful isolated database test means “Tests passed”. Neither means “Safe to migrate”. `api/src/oracle.ts` and `E/live/oracle-check.ts` currently leave too much room for that misunderstanding.

## Round 2. Disagreements

### Claude

**Creator of Claude Code:** We wrote the same answer apart from each other: conclusions first, creation last, one place where everything missing is settled. So let us spend this round only on what we do not share.

**Steve Jobs:** Linus wants a draft without a workspace until placement is settled. No. "Which product is this for?" is the most natural question in the world, and the answer is a name. The name is the workspace. It costs nothing and creates nothing outside. If the work later moves to another product and the first one is empty, offer to remove it. Do not make a person carry a homeless draft through three screens.

**John McCarthy:** One correction to my own opening. I said the architect should speak once, after the requirements. The owner asked for something else: the catalogue is looked through when an iteration is created. Both are possible. The architect looks at creation, and what comes out are questions and facts that go into the requirements. The decision, extend or new, is made once, together with G1. Looking is cheap. Deciding twice is not.

**John McCarthy:** A rule that settles most of this: read early what exists, create late what is new. An existing schema and existing code are evidence for the design, so they are read before it. A new project and a new schema are consequences of the design, so they come after it.

**Creator of Claude Code:** I accept Linus's point on Oracle, against my own habit of asking for everything. The generated tests use a throwaway Oracle. A new product can be built and tested without any linked schema. So three cases: no data, new data, existing data. Only the third needs a schema before the design. For new data the schema can wait, and Prepare says so instead of blocking.

**Creator of Claude Code:** Jony's "Start build" button after the plan was approved is one stop too many. Approving the plan is the permission to build. If Prepare finds everything in place, the build starts and the page says so. If something is missing, the button that settles the last item is the one that starts the build. The spending limit is shown at the plan.

**Steve Jobs:** Jony gives us five words instead of the drawing. The owner decided that the drawing stays the main picture, with its branches for backend, frontend and tests. We add one node, Prepare, between Plan and the branches. And its nicest trick: until the requirements are approved, the branches are dotted. After G1 the ones you do not need disappear. That answers "both or just one?" without a single word.

**Creator of Claude Code:** And practice does not end at the design. Its use is to walk the whole road, so its Prepare is a pretend one that says what live would create. The button "Use this request for live work" sits at the top all the time and starts a new iteration with the same text. No approval is carried over.

**John McCarthy:** On the second service I side with Jony, for now with one repository as the advice. The question is whether it is released on its own. If yes, a repository of its own is right, and the product cannot do it today. Then it must say so honestly at that moment, and not after the plan.

### The motions

- **M1** The first screen asks what to build and for which product. A new product name creates the workspace at once; an empty one left behind by a move can be removed. No connection step before that.
- **M2** The wizard no longer asks "what it needs" (builds). The requirements propose backend, frontend, and data (none, new, existing), each with the requirement that causes it. The person confirms or corrects them at G1 and can reopen that later, which reopens what depends on it.
- **M3** The architect looks through the catalogue at creation and asks what is unclear. Existing or new service is decided ONCE, with G1. The design advice after the specification stays as the second moment.
- **M4** Read early what exists, create late what is new. Existing code and an existing schema are read and approved as a baseline before requirements or design rely on them. New projects are created only after the plan is approved.
- **M5** A new stage "Prepare" between Plan and Build lists only what this work needs and what is missing. GitLab projects, check commands, where checks run, access. Nothing to do means no stop. Settling the last item starts the build; there is no separate Start button.
- **M6** New data does not need a linked schema for the build, because tests use a throwaway Oracle. Prepare mentions it without blocking. Existing data needs its schema read before the design.
- **M7** The page is the source for repository address and checks. Creating or binding a project connects it for real. The JSON file is imported once and then no longer needed. A different address stops the work.
- **M8** One backend repository per product is the advice. If a service must be released on its own, the architect says so at the design, and a second repository is a later extension.
- **M9** Practice walks the whole road with a pretend Prepare. "Use this request for live work" starts a new live iteration with the text only.
- **M10** Setup that the person wants to do beforehand stays possible in Manage, but nothing asks for it.

### Codex

#### Replies

**Creator of Codex:** Steve, I accept M1. `NewWorkspaceDialog.tsx` already makes a workspace cheap. But an existing product needs a different first answer. “I have code” must let me select a local folder or an existing GitLab project, even for a two-line fix. If the code has no project on our GitLab server, read it locally. At Prepare, offer to create a project and publish the approved starting version. Show exactly what will leave the computer.

**Linus Torvalds:** M5 is wrong. I fix a missing GitLab credential, close the page, and an hour later discover I bought a build. Fixing access is permission to check access. The Plan button can say “Approve plan and start build” when everything is ready. Otherwise it says “Approve plan and prepare”. Once blocked, require “Start build”. `Engine:1594–1598` already demonstrates the cost of treating a recorded event as proof of something else.

**Jony Ive:** Steve, keep the branches. My five words were intended as navigation. Your dotted branches are better. But disappearing branches need an explanation. At Requirements, leave a small summary visible in the drawing, such as “Backend only · Existing data”. Selecting it opens the reasons and “Change”. If the architect discovers a storage need during Design, return there with the proposed correction already filled in. Keep the person's previous answers.

**Creator of Codex:** M3 needs a boundary. At creation, searching the local catalogue is free. Asking Claude Code to interpret it belongs after “Start analysis”, with the spending limit visible. And M9 loses attachments. A photograph of a defect or a supplied specification may be the entire request. “Use this request for live work” should copy the original inputs, show them for review and discard every simulated conclusion, connection and approval.

**Linus Torvalds:** M8 hides a failure until Design. `E/gitlab/service.ts:50–54` gives us one backend repository. Say that at G1 when recommending a new service. Independent release does not prove a separate repository is necessary. If the required layout cannot be supported, stop there. Also, two iterations can reach Prepare with the same missing project. Lock creation per workspace and purpose, reread the binding, and reuse it. Never let the second iteration silently replace the first one's target.

**Jony Ive:** A shared schema changes the language. On Existing data, ask “Does another system use this schema?” Offer “Yes”, “No” and “I don't know”. For yes or unknown, show which existing objects the design would touch and ask separately before accepting changes to them. `api/src/oracle.ts:38–62` establishes access alone. Prepare should say “Existing structure reviewed”. The person must never infer that the application has permission to change a shared database.

**Creator of Codex:** Settings need an explicit home. Manage → Settings holds GitLab server, default group, Oracle server, credential status, Claude Code, model and spending defaults. Workspaces holds group overrides, project bindings, schema references and repository commands and execution locations. Services records ownership and which repository each service uses. The iteration records approved scope, source revisions, relevant schema baseline, model and limits. Prepare edits the owning setting in place and tells you which other iterations the change affects.

**Linus Torvalds:** After G1 changes, compare the new scope with the approved plan. A frontend project already created stays connected, even when this iteration no longer needs it. Cancel pending creation for removed parts. Invalidate affected checks and approvals. If another iteration changed a binding or the source revision moved, show the difference before continuing. `E/live/service.ts:63–88` is precisely why an imported JSON address cannot remain a second authority.

**Jony Ive:** Closing Prepare must be ordinary. The iteration page remembers completed rows, shows “Waiting for you” in the drawing and returns to the first unfinished item. If GitLab accepted a creation request just before the page closed, the engine finds its result before offering another attempt. No duplicate project. No surprise build. I side with Linus on M5. The last button should describe the consequence the person is choosing.

#### Votes

| Motion | Creator of Codex | Linus Torvalds | Jony Ive |
|---|---|---|---|
| M1 | Yes — A local name costs little. | Yes — Explicit product selection makes ownership clear. | Yes — Give work a home immediately. |
| M2 | Yes — Requirements justify each part. | Yes — Dependent approvals must expire. | Yes — Show consequences beside the decision. |
| M3 | Yes — Separate discovery, choice and design. | Yes — One service decision removes conflicting answers. | Yes — Advice arrives when useful. |
| M4 | Yes — Existing evidence informs new work. | Yes — Approve sources before publishing anything. | Yes — Delay commitments until their purpose is clear. |
| M5 | No — Resolving credentials cannot authorize spending. | No — A successful retry could start paid work. | No — The final action must name its consequence. |
| M6 | Yes — Isolated tests remove unnecessary setup. | Yes — Linked databases stay untouched. | Yes — Explain why no connection is needed. |
| M7 | Yes — Import once, confirm, then retire JSON. | Yes — One authoritative destination prevents wrong pushes. | Yes — Make effective settings visible and editable. |
| M8 | No — Unsupported layouts must surface at G1. | No — Release independence alone proves too little. | No — Explain the limitation before accepting service advice. |
| M9 | No — Attachments may contain the actual request. | No — Preserve original inputs, discard simulated state. | No — Keep everything the person supplied. |
| M10 | Yes — Optional preparation helps returning users. | Yes — Validate again when resources are used. | Yes — Manage stays available without interrupting first use. |

#### Amendments

1. **M1** — Create the local workspace when the person saves a new product name, allow existing local code without GitLab, and offer removal only when the abandoned workspace is empty.
2. **M2** — A correction at any later stage reopens dependent decisions and checks, cancels obsolete pending actions and retains existing resources.
3. **M3** — Search the catalogue at creation, begin paid interpretation only after analysis authorization, and require a reason for overruling service advice at G1.
4. **M4** — Require explicit approval before publishing local code or proposing changes to existing shared Oracle objects, and never execute SQL changes against the linked schema during preparation or build.
5. **M5** — Use “Approve plan and start build” when ready and “Approve plan and prepare” otherwise, followed in the latter case by an explicit “Start build”.
6. **M5/M7** — Persist preparation progress, serialize project creation by workspace and purpose, reconcile interrupted operations, and recheck the approved targets before starting.
7. **M8** — Recommend one shared backend repository at G1, explain the current limitation there and block unsupported layouts before detailed design.
8. **M9** — Copy the original request and attachments into a fresh live iteration without simulated decisions, resources or approvals.

#### Prepare

**Creator of Codex:** This is the proposed clickable screen. Prepare sits between Plan and the existing build branches. The following is the complete row catalogue. Show applicable rows only, unfinished first. Collapse successful rows under “Ready”. Each button opens one focused panel or performs the named action. After correction, rerun the affected checks automatically. A failed check shows its actual reason beneath the row.

### Access and projects

| When it appears | Row text | One button | Green when |
|---|---|---|---|
| Every live build | GitLab access | Check access | Stored token works against the approved server with required access. |
| GitLab token missing or expired | GitLab sign-in needed | Show terminal command | The credential is stored through the terminal and access succeeds. |
| A project must be created | GitLab group | Choose group | The exact group exists and creation is permitted. |
| Approved work requires frontend | Frontend project | Connect or create | The approved project exists and its identity is recorded. |
| Approved work requires backend | Backend project | Connect or create | The approved shared backend project exists and is bound. |
| The iteration needs the artifacts repository | Artifacts project | Connect or create | The approved artifacts project exists and is bound. |
| Existing local code needs publishing | Publish existing code to GitLab | Review and publish | The person approves the files and destination, and the published revision matches. |
| A creation request was interrupted or its result is uncertain | Check whether the project was created | Check result | The exact outcome is established and any verified binding saved. |
| Each selected code repository | Source and destination | Review source | Project identity, clone address, push destination and approved revision agree. |
| Each repository receiving changes | Branch and permissions | Check permissions | Required branches exist or can be created, and the intended work is permitted. |

**Linus Torvalds:** “Connect or create” opens a preview with two explicit choices, “Use existing project” and “Create new project”. Show server, group, project path, purpose and service. Existing projects require identity verification. Creation requires a distinct confirmation inside that panel. A matching name alone proves nothing. For an already bound project, run the check automatically. Never invite the person to create it again.

### Database

| When it appears | Row text | One button | Green when |
|---|---|---|---|
| Existing Oracle structure is required | Existing schema access | Check connection | The stored credential reaches the approved server and schema with required read access. |
| Existing structure informed the design | Existing structure reviewed | Review changes | Relevant metadata matches the approved baseline or affected decisions have been approved again. |
| Shared or unknown-ownership objects would change | Changes affecting other systems | Review affected objects | The person explicitly approves the proposed changes to named objects. |
| New or existing Oracle work needs database tests | Isolated Oracle tests | Check test environment | A disposable Oracle environment can start and is separate from the linked schema. |
| New data has no linked schema | No live schema needed for this build | View explanation | Automatically satisfied when isolated testing is selected. |

**Linus Torvalds:** The existing-schema rows are rechecks. Their first review happened before the design relied on them. If the baseline changed, “Review changes” returns to the affected decision. `E/live/oracle-check.ts` is the boundary for isolated checks. A green environment row means the test environment works. Generated tests have yet to run. No row says “Safe to migrate”.

### Commands, execution and start

| When it appears | Row text | One button | Green when |
|---|---|---|---|
| Each code repository requiring checks | Where checks run | Choose location | The confirmed local or container environment is available. |
| A repository needs installation or setup | Prepare dependencies | Confirm setup | The person approves the command and preparation succeeds in the chosen environment. |
| Each repository requiring a build | Build command | Confirm command | The command is approved and its required tools are available. |
| Each repository requiring tests | Test command | Confirm command | The command is approved and its required tools are available. |
| Every live build | Claude Code and tools | Check tools | Authentication, selected model and required tools are available. |
| Every live build | Spending limit | Review limit | The effective limit is confirmed and sufficient budget remains. |
| Another iteration is preparing the same resource | Another iteration is preparing this project | View iteration | Its operation finishes and the resulting binding is revalidated. |
| An approved setting, source or scope changed | Your approved plan has changed | Review differences | Affected decisions are approved again and dependent checks pass. |

**Jony Ive:** The footer carries the decision. While blocked, it says “Three items need attention”, with the actual count. When ready, show the affected projects, database approach, model and remaining spending limit beside **Start build**. If Plan already authorized an immediately ready build, Prepare passes automatically. Practice uses the same drawing and rows, clearly marked “Simulation”, with **Simulate build**. No real credentials, projects, database connections or spending.

### Claude's votes

| Motion | Creator of Claude Code | Steve Jobs | John McCarthy |
|---|---|---|---|
| M1 | Yes: a name costs nothing | Yes: start with the idea | Yes |
| M2 | Yes | Yes: fewer questions at the door | Yes: conclusions, not premises |
| M3 | Yes: one decision, better informed | Yes | Yes: and it keeps the owner's wish |
| M4 | Yes | Yes | Yes: evidence before design |
| M5 | Yes: no build money before green | Yes: invisible when nothing is missing | Yes |
| M6 | Yes | Yes | No: an unlinked target must stay visible later |
| M7 | Yes: one address, one truth | Yes: nobody writes JSON | Yes |
| M8 | Yes: honest about today | No: one repository, no footnotes | Yes |
| M9 | Yes | Yes | Yes |
| M10 | Yes | No: two doors to one room | Yes |

### Result

| Motion | Yes | No | What happened |
|---|---|---|---|
| M1, M2, M3, M4, M7 | 6 | 0 | Accepted, with Codex's additions |
| M6 | 5 | 1 | Accepted. The page keeps saying that a real schema is needed later |
| M10 | 5 | 1 | Accepted |
| M5 | 3 | 3 | Changed: the last row does not start the build. The person does |
| M8 | 2 | 4 | Changed: the shared backend project is explained at G1, not at the design |
| M9 | 3 | 3 | Changed: files are carried over too |

## Round 3. Closing

### Claude

**Creator of Claude Code:** Linus is right about M5 and I was wrong. Fixing a sign-in must never start spending. The button says what follows: "Approve plan and start build" when everything is in place, otherwise "Approve plan and prepare", and then a "Start build" that the person presses.

**Steve Jobs:** I lose M8 and I am glad. Tell people about the one repository at the moment the architect says "new service", not two approvals later. But the Prepare table has more than twenty rows. That is the wall of setup we came here to remove. A person sees three groups: Projects, Database, Checks. A check that passes by itself is one green line, "9 checks passed". A row is shown only when it needs you.

**John McCarthy:** M9 falls too: copy the attachments, not only the text. And Jony's question, "Does another system use this schema?", with "I don't know" as an answer, is the best question of this meeting. It asks for exactly what the machine cannot find out.

**Creator of Claude Code:** Two limits. Publishing local code to a new GitLab project is a feature of its own and sends code off the computer. The flow has a place for it, and the owner decides whether it comes in the first version. And if the person says at the start that a database exists, code and schema are read together and approved as one baseline. One stop, not two.

**John McCarthy:** One thing must be said to the owner plainly. They approved two looks by the architect. We keep both looks, and take away one of the two decisions. That is theirs to accept or refuse.

### Codex

#### Closing

**Creator of Codex:** I sign with the corrections below. G4 now distinguishes approving a plan from authorizing a build. Prepare preserves that distinction. Describe still needs an existing database without existing code, and Start needs an explicit authorization for paid analysis.

**Linus Torvalds:** I refuse to sign the current wording. `live/service.ts` can take a repository address from the workspace file while merge uses the GitLab binding. That is the most important fact missing from Today. Prepare must also recheck its targets before spending begins. Fix those and I sign.

**Jony Ive:** I sign the flow. Steve is right about the three groups in Prepare. I disagree with hiding every successful result. The person must still see which projects will receive the work, especially when Prepare disappears. G4 is the place for that. The owner's decision about the two architect reviews remains open.

#### Corrections

1. **Today — Settings**

   > Three pages and a file you write by hand

   **Replace with**

   Settings, Workspaces and the iteration wizard share setup. A hand-written workspace file supplies check commands and can override the code address. Merge uses the GitLab binding. The two addresses can disagree.

   `engine/src/live/service.ts`, lines 63–88 and 190–200.

2. **Describe — Missing starting case**

   > What exists already: nothing, code, or code and a database.

   **Replace with**

   What exists already? Nothing, code only, a database only, or both. Existing code may be local without GitLab.

   Agreed M1 and M4. A new application can use an existing Oracle schema.

3. **Start — Authorization and access**

   > The engine checks only what thinking needs: Claude Code is signed in, there is money left, and the existing code can be read.

   **Replace with**

   For live work, check Claude Code, the remaining budget and access to any existing code or schema. Show the analysis limit. Press **Start paid analysis** to authorize it. Catalogue search is free. Practice needs no live connections.

   Agreed M3 and M4.

4. **Prepare — Binding and final checks**

   > Settling the last row does **not** start the build. You press **Start build**.

   **Replace with**

   Bind each existing project when its identity is confirmed and each new project when creation succeeds. Settling the last row never starts the build. Both build buttons recheck the approved projects, sources, database evidence, checks and budget. If anything changed, stop and reopen the affected decision.

   Agreed M5/M7.

5. **Existing schema — Contradictory promise**

   > The engine reads tables, columns, keys and the migration history, and no rows.

   **Replace with**

   Read Oracle's structure, including tables, columns and keys. Never read table rows. Use migration files from the approved code when available. Otherwise mark migration history unknown.

   The document's **Never** rule excludes reading migration history stored in table rows.

6. **Returning product — Unsafe shortcut**

   > No "What exists", no Prepare. G4 says **Approve plan and start build**.

   **Replace with**

   Reuse an approved baseline while it remains current. Reopen What exists if relevant evidence changed. Skip Prepare only when all required checks pass. G4 then says **Approve plan and start build**.

   Agreed M2 and M5.

7. **Today — Architect**

   > On the service: before the requirements, and again after them. On the design: after the specification.

   **Replace with**

   For backend work, the architect advises before requirements and checks again afterward. An earlier decision can stand. Frontend-only work can skip the service check. Architecture follows specification.

   `engine/src/engine/engine.ts`, lines 516–540 and 812–821.

8. **Today — Existing Oracle schema**

   > Its name is stored and the sign-in tested. Its tables are never read.

   **Replace with**

   The workspace stores the schema reference. The built-in test signs in, runs a test query and checks permission to create tables. It does not inspect application tables. A custom check can replace it.

   `api/src/oracle.ts`, lines 40–45. `engine/src/live/service.ts`, lines 98–109.

9. **Multiple services — Missing enforcement**

   > It shares the backend project, as a folder of its own. You are told this at G1, when a new service is recommended.

   **Replace with**

   At G1, explain that all backend services in this product must share one GitLab project. Show the proposed folder for each new service. If separate projects are required, stop before specification.

   Agreed M8, subject to owner decision 2.

10. **Corrections — Moving between products**

   > It moves there at G1. If the first workspace is empty, you can remove it.

   **Replace with**

   At G1, confirm the destination product. Recheck its sources, schema and service catalogue. Reopen affected approvals and cancel pending actions for the old product. Keep existing resources. Offer removal of the abandoned workspace only if empty.

   Agreed M1 and M2.

### What happened to the corrections

Claude accepted all ten, shortened, and they are in the agreed flow. That includes the two that Linus Torvalds asked for before signing: the two code addresses, and one last check before the build starts.
