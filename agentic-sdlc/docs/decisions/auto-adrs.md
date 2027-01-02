# Auto-ADRs

Questions that came up while building AGENTIC-SDLC, the default that was chosen, and what that choice means for you.

On 2026-12-17 the project owner asked that open questions be settled with sensible defaults and written down here instead of being asked. Entries 001–004 are answers the owner gave directly before that instruction. Everything after them is a default you can overturn.

A default never changes an immutable control from the implementation plan: Oracle-only persistence, the release pipeline gate, G5 being non-skippable, secret handling, or UI-first operation.

---

## AUTO-ADR-001: Which UI.zip design is the source of truth
- Status: Accepted (decided by owner)
- Date: 2026-12-17 · Milestone: M0
- Question: UI.zip holds a React app and a static HTML mockup, and they disagree on fonts and on how approvals open. Which one do we follow?
- Context: Colours, spacing and radii are the same in both. The React app uses Dubai / Plus Jakarta Sans and modal dialogs. The HTML uses Inter and a 360px right-hand review rail, and has two extra screens. Plan §0.2 makes the ZIP the visual authority.
- Decision: The React app in `src/` is primary. The HTML is used only for screens the React app does not have.
- Alternatives considered: HTML primary (would discard working React components); tokens only (would need a layout approval for every screen).
- Impact: M1 ports the existing components with little redesign. If you later prefer the right rail, gate and clarification screens need re-layout; the engine and API are unaffected.
- Revisit when: A new design package is supplied.

## AUTO-ADR-002: Which GitLab the feasibility work targets
- Status: Accepted (decided by owner)
- Date: 2026-12-17 · Milestone: M0
- Question: Where do we prove the GitLab integration works?
- Context: The product will run against a self-hosted GitLab Free instance, described as version "16.17". No GitLab access is configured on this machine.
- Decision: Run the spikes against a throwaway group on gitlab.com. Treat self-hosted GitLab Free as the real target.
- Alternatives considered: Testing directly on the self-hosted instance (not reachable from here yet); mocks only (would leave the riskiest integration unproven).
- Impact: A green result on gitlab.com is necessary but not sufficient. The same spike must be re-run on the self-hosted instance before M2 is called done.
- Revisit when: Access to the self-hosted instance is available.

## AUTO-ADR-003: Which Oracle database the feasibility work uses
- Status: Accepted (decided by owner)
- Date: 2026-12-17 · Milestone: M0
- Question: Generated apps must be verified against real Oracle. Which Oracle?
- Context: Plan §5.4 forbids substitutes such as H2 or PostgreSQL and requires an approved, isolated environment.
- Decision: Oracle Database Free in a local container (`gvenzl/oracle-free`, pinned by digest).
- Alternatives considered: An organisation-provided instance (none supplied); deferring Oracle to M2/M3 (leaves a high-risk unknown for later).
- Impact: Needs Docker running and a few GB of disk. Results prove compatibility with Oracle Database Free, not with a specific production Oracle release.
- Revisit when: The organisation names its production Oracle version.

## AUTO-ADR-004: Whether feasibility work may call Claude for real
- Status: Accepted (decided by owner)
- Date: 2026-12-17 · Milestone: M0
- Question: Proving headless Claude Code and Spec Kit works consumes Claude usage. Is that allowed?
- Context: Plan §4.1 requires a compatibility spike before choosing between the CLI and the Agent SDK.
- Decision: Yes, for a handful of short runs with a cheap model, a turn cap, a budget cap and a temporary working directory.
- Alternatives considered: Recorded fixtures only (cannot prove cancellation, permissions or structured output actually work).
- Impact: A small amount of Claude usage during M0.
- Revisit when: A spike needs a long or expensive run.

## AUTO-ADR-005: What to do where the prototype's behaviour contradicts the plan
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M0
- Question: The prototype lets you skip the final sign-off, skip a clarification question, and request a fix without naming a phase. The plan forbids or tightens all three. Which wins?
- Context: Plan §0.2 says functional requirements govern behaviour and design assets govern presentation. §1.5 makes the final gate non-skippable.
- Decision: The plan wins on behaviour; UI.zip wins on looks. G5 shows Skip disabled with a reason, clarification offers "defer as blocker", and Fix asks for a target phase.
- Alternatives considered: Copying the prototype as-is (would break immutable controls).
- Impact: A few dialogs get extra fields compared with the mockup. Nothing to reverse.
- Revisit when: Never for G5. The rest only if the plan changes.

## AUTO-ADR-006: Third-party services and keys inherited from the prototype
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M0
- Question: The prototype pulls in the Gemini SDK, asks for a Gemini API key and loads fonts from public CDNs. Do we keep any of that?
- Context: It was generated in Google AI Studio. Plan §5.1 says no new external services without human approval, and Mission Control runs locally.
- Decision: Drop the Gemini SDK, its key and the unused Express dependency. Serve fonts and icons from the app itself.
- Alternatives considered: Keeping CDN fonts (leaks a request to third parties on every load and breaks offline).
- Impact: Mission Control works offline and needs no Gemini key.
- Revisit when: A feature genuinely needs an external service.

## AUTO-ADR-007: The Dubai font
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M0
- Question: The design's first-choice font is Dubai. May we bundle it?
- Context: Dubai has its own licence terms. Plus Jakarta Sans is already the declared fallback in the prototype's CSS and is OFL-licensed.
- Decision: Do not bundle Dubai unless its licence text is obtained and allows redistribution. Ship Plus Jakarta Sans. Keep `"Dubai"` first in the font stack so machines that have it installed still use it.
- Alternatives considered: Bundling it anyway (licence risk); hotlinking it from cdnfonts (same risk plus a runtime dependency).
- Impact: On most machines text renders in Plus Jakarta Sans, so line lengths differ slightly from a Dubai rendering. Reversible by adding the font files.
- Revisit when: You confirm the Dubai licence covers this use.

## AUTO-ADR-008: GitLab version to build against
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M0
- Question: The target was described as GitLab "16.17", but the 16.x line ended at 16.11. Which API level do we assume?
- Context: Building against features newer than the server would fail only after deployment. 16.11 no longer receives security fixes.
- Decision: Use GitLab 16.11 REST v4 as the compatibility floor and flag anything that needs newer.
- Alternatives considered: Assuming 17.x (might not run on the real server); waiting for confirmation (blocks work that does not depend on it).
- Impact: Safe on 16.11 and later. If the instance is actually 17.x nothing breaks. Upgrading the instance is worth raising with its administrator.
- Revisit when: The exact version from `GET /api/v4/version` is known.

## AUTO-ADR-009: Controls GitLab Free cannot enforce
- Status: Accepted (auto-default, interim)
- Date: 2026-12-17 · Milestone: M0
- Question: GitLab Free has no enforced MR approval rules, no push rules and no built-in dependency scanning, yet the plan wants production mode blocked when a required protection cannot be enforced. What do we do until that is settled?
- Context: Plan §2.3. The target instance is Free.
- Decision: Local and dev use run with compensating controls (engine-enforced G5, protected branches, "pipelines must succeed", an open-source dependency scanner in CI) and are labelled non-production. Production mode reports BLOCKED.
- Alternatives considered: Treating the compensating controls as equivalent (that would be a silent downgrade); blocking all use (stops development for no safety gain).
- Impact: Work continues. You will not be able to run production-mode releases on Free until you approve a policy profile in M2 or move to a tier that has these features.
- Revisit when: M2 designs GitLab provisioning.

## AUTO-ADR-010: Where the engine's own code lives during M0 and M1
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M0
- Question: The plan puts the orchestration code inside each product's `agentic-sdlc` project. Where do we develop it now, and how does it get into product groups later?
- Context: Plan §0.1 item 2 and §2.1. No product group exists yet.
- Decision: Develop it in this folder as the reference `agentic-sdlc` project, in a local git repository with no remote. Decide template-push versus vendoring in M2.
- Alternatives considered: Deciding the distribution model now (nothing in M0/M1 depends on it).
- Impact: None on M0/M1. M2 owns the distribution decision.
- Revisit when: M2 starts provisioning real projects.

## AUTO-ADR-011: How Spec Kit commands that are missing or conversational get handled
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M0
- Question: Spec Kit's clarify command expects a chat, and `converge` may not exist in the installed version. How do we meet the plan's UI-driven clarify and converge?
- Context: Plan §4.1 allows an explicitly approved adapter extension and forbids silently substituting behaviour.
- Decision: Let the S2 spike establish what 0.15.0 really provides. Anything missing is reported as a compatibility finding with a proposed adapter, never emulated quietly. Clarify is split into "extract questions", "answer in the UI", "apply answers".
- Alternatives considered: Writing our own replacement commands up front (might duplicate what Spec Kit already does).
- Impact: The compatibility report carries the verdict per command.
- Revisit when: The Spec Kit version changes.

## AUTO-ADR-012: Keeping Spec Kit away from our branches
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M0
- Question: Spec Kit can create its own `NNN-feature` branches, but the plan requires `feature-agentic/<name>`. How do we stop the two colliding?
- Context: Plan §3.3 already requires mutating Spec Kit commands to run in a temporary workspace.
- Decision: Run Spec Kit only in an isolated temporary directory that is not a git repository, and verify in the spike that no branch appears.
- Alternatives considered: Running it in the real repo and deleting its branches afterwards (destructive and racy).
- Impact: Spec Kit never touches delivery branches.
- Revisit when: Spec Kit requires a git repository to function.

## AUTO-ADR-013: Java version for generated backends
- Status: Accepted (auto-default, pending spike evidence)
- Date: 2026-12-17 · Milestone: M0
- Question: The plan recommends Java 21; this machine has Java 25 LTS. Which do generated apps target?
- Context: Plan §5.1 says "supported Java LTS (recommend Java 21 subject to compatibility)".
- Decision: Target Java 21 bytecode unless the S4 spike finds a reason not to. Record what was actually run.
- Alternatives considered: Java 25 as the default (newer, but departs from the plan's recommendation without a demonstrated benefit).
- Impact: One compiler setting. Easy to change before M3.
- Revisit when: S4 completes, and again when M3 generates the first backend.

## AUTO-ADR-014: SQLite library and TypeScript major
- Status: Accepted (auto-default, pending spike evidence)
- Date: 2026-12-17 · Milestone: M0
- Question: Node 22's built-in SQLite is marked experimental, and TypeScript 7 is new enough that lint and test tooling may not support it. What do we pin?
- Context: Plan §1.1 requires exact versions pinned after a compatibility spike.
- Decision: Let S0 test both. Prefer whichever combination installs without native build steps and passes lint, typecheck and tests on Windows.
- Alternatives considered: Pinning by reputation (the point of the spike is not to guess).
- Impact: Recorded in `toolchain.lock.json`, which you approve at the M0 review.
- Revisit when: S0 completes.

## AUTO-ADR-015: Order of work between UI, API and CLI in M1
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M1
- Question: M1 includes CLI adapters, but the plan forbids building CLI-only functionality first. In what order do we build?
- Context: Plan §13 and §10.
- Decision: UI and API first. The CLI comes after as a thin client of the same API.
- Alternatives considered: CLI first for faster engine testing (explicitly ruled out by the plan).
- Impact: Every capability is reachable from the UI the day it exists.
- Revisit when: Not expected to change.

## AUTO-ADR-016: TypeScript 6 instead of the prototype's TypeScript 7
- Status: Accepted (auto-default), settles the TypeScript half of AUTO-ADR-014
- Date: 2026-12-17 · Milestone: M0
- Question: The UI prototype uses TypeScript 7. Can we?
- Context: We tried it. typescript-eslint 8.76.0 requires TypeScript below 6.1, so npm refuses to install the two together. Linting is mandatory (plan §5.5). 6.0.3 installed, typechecked and linted.
- Decision: Pin TypeScript 6.0.3.
- Alternatives considered: TS 7 with `--legacy-peer-deps` (an unsupported combination under our main quality gate); TS 7 without linting (breaks §5.5).
- Impact: Nothing visible. The ported UI code compiles under 6.0.3 instead of 7.
- Revisit when: typescript-eslint supports TypeScript 7.

## AUTO-ADR-017: SQLite library
- Status: Accepted (auto-default), settles the SQLite half of AUTO-ADR-014
- Date: 2026-12-17 · Milestone: M0
- Question: Built-in `node:sqlite` or `better-sqlite3` for the journal?
- Context: Both worked on Windows. The built-in one is experimental on Node 22. better-sqlite3 installed from a prebuilt binary in about 8 seconds.
- Decision: better-sqlite3 13.2.0, behind an interface so it can be swapped.
- Alternatives considered: `node:sqlite` (experimental API underneath the component that must be most reliable).
- Impact: One native dependency.
- Revisit when: `node:sqlite` is stable on the Node version we pin.

## AUTO-ADR-018: How agent file access is restricted
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M0
- Question: Spec Kit needs the agent to write files. Which permission flags let it do that without giving it the rest of the disk?
- Context: We tested three. A plain `--allowedTools Write` let the agent write a file outside its workspace and read another one there, with no warning. `--restricted` blocked both but also blocked the write it was supposed to make. Path-scoped rules allowed the inside write and denied both outside attempts.
- Decision: Every agent run uses `--permission-mode dontAsk` with `Read(./**)` and, only where writing is needed, `Edit(./**)`. No bare file-tool allow rules anywhere.
- Alternatives considered: Bare allow rules (unsafe, demonstrated); `--restricted` alone (does not do the job); trusting the prompt to keep the agent in place (not a control).
- Impact: This is a security boundary for M3 onwards. It gets a regression test, and the probe is re-run on every Claude Code upgrade.
- Revisit when: Claude Code is upgraded, or we add an OS-level sandbox.

## AUTO-ADR-019: Claude Code CLI or Agent SDK
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M0
- Question: Should the engine call Claude through the CLI or the SDK?
- Context: Both passed the spike. Killing the CLI took about half a second; aborting the SDK took about seven. The SDK adds a dependency that wraps the same binary.
- Decision: CLI, behind an adapter interface.
- Alternatives considered: Agent SDK (kept as the fallback; its `maxTurns` option is its main advantage).
- Impact: Runs are bounded by dollars and wall-clock time, not by turn count.
- Revisit when: We need a hard turn limit, or the CLI's stream format changes.

## AUTO-ADR-020: Docker was not working on this machine
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M0
- Question: Docker Desktop's processes were running (since 24 November) but its engine did not answer, and the WSL Ubuntu disk is missing. Do we restart Docker Desktop to unblock the Oracle and Linux checks?
- Context: Restarting would kill a program the owner had running, and might take other containers or work with it. The two checks can run later unchanged.
- Decision: Do not touch it. Build both checks so each is a single command, mark them BLOCKED, and report the unblock step.
- Alternatives considered: Force-restarting Docker Desktop (not ours to stop); installing Oracle natively (heavy, system-wide, hard to undo); testing on H2 instead (forbidden).
- Impact: "Runs against real Oracle" and "runs on Linux" are unproven at the M0 review.
- Revisit when: Docker is working.

## AUTO-ADR-021: What a blocked release does when it is unblocked
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M0
- Question: The plan names a BLOCKED release state but not where a release goes after the blocker is fixed. Back to where it was?
- Context: Plan §7.3 requires fresh evidence after any fix or new commit. Returning straight to READY_TO_TAG would let old pipeline results authorise a tag.
- Decision: An unblocked release returns to AUTHORIZED and walks merges, docs and pipelines again. Each step is idempotent, so finished work is only re-checked.
- Alternatives considered: Return to the previous state (can skip re-verification); require a brand new release (loses the authorisation and audit trail for no gain).
- Impact: Unblocking can take a little longer. It cannot produce a tag on stale evidence.
- Revisit when: M4 builds release coordination.

## AUTO-ADR-022: Where the tracked copy of UI.zip lives
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M0
- Question: UI.zip was supplied in the project root, but the design source belongs with the UI. Move it?
- Context: DESIGN.md references the package by hash.
- Decision: Commit a byte-identical copy at `agentic-sdlc/ui/design-source/UI.zip`. Leave the original where it was and git-ignore it.
- Alternatives considered: Moving the original (rearranges a file the owner placed).
- Impact: One tracked copy. You can delete the root one whenever you like.
- Revisit when: Never.

## AUTO-ADR-023: Spec Kit 1.5.1 instead of the installed 0.15.0
- Status: Accepted (owner asked for it, conditional on the spike passing)
- Date: 2026-12-17 · Milestone: M0
- Question: M0 pinned Spec Kit 0.15.0 only because it was already installed. The latest stable release is 1.5.1. Can we use it?
- Context: A major version apart, and our adapter depends on skill names, a PowerShell script and which files each command writes. The S2 spike was run unchanged against 1.5.1 and passed 14/14.
- Decision: Pin 1.5.1 at commit `76b80b5f439b7413978c2b28c752a09f92918b3e`. The engine will use its own install from that commit. The global `specify` on the machine is left as it was.
- Alternatives considered: Staying on 0.15.0 (no reason left to); upgrading the global install (would change a tool used outside this project); pinning the tag only (tags can move).
- Impact: Nothing to migrate, because nothing was built on Spec Kit yet. If you run `specify` by hand you will still get 0.15.0.
- Revisit when: A later release has something we need. Re-run S2 first.

## AUTO-ADR-024: No approval stop between milestones
- Status: Accepted (decided by owner)
- Date: 2026-12-17 · Milestone: M0 onwards
- Question: The approved plan stopped for a review after M0 and after M1. Should work keep waiting at those points?
- Context: After the M0 report the owner said: "go on onwards without asking me for milestone starting or continuing non-stop work".
- Decision: Continue from milestone to milestone. Each still ends with tests and a written evidence report before the next begins. M0's toolchain lock and system ADRs count as accepted.
- Alternatives considered: Keeping the stops (directly against the instruction).
- Impact: You review after the fact instead of before. Each milestone sits on its own branch, so any of them can be rejected or reworked. Things that could not be verified stay marked blocked; this waiver does not turn them into passes.
- Revisit when: You want a stop back at any point.

## AUTO-ADR-025: Which gates can be skipped
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M1
- Question: The plan names G5 as non-skippable and allows Skip "conditionally" elsewhere. Which of G1 to G4 can be skipped?
- Context: AC-52 says no implementation may start before a human has confirmed and approved the architecture.
- Decision: G1, G2 and G4 can be skipped with a rationale, a risk and a compensating control. G3 and G5 cannot. `policy.yaml` carries this, and the engine refuses to load a policy file that makes G3 or G5 skippable.
- Alternatives considered: Making G3 skippable (would let implementation start without an approved architecture); making every gate mandatory (the plan explicitly wants a conditional Skip).
- Impact: The Skip button is disabled on G3 and G5, with the reason shown.
- Revisit when: Defect-fix flows are built in M6, which may omit design review after a recorded impact assessment.

## AUTO-ADR-026: Waiting for the architecture choice
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M1
- Question: Choosing the architecture is a human step between two gates. The plan's 17 iteration states have no state named for it.
- Context: The plan lists the states explicitly (§1.6).
- Decision: Use `WAITING_CLARIFICATION` with `waiting_for: architecture_selection`.
- Alternatives considered: Adding an 18th state (changes a list the contract fixes); treating the choice as part of G3 (G3 approves the design that follows from the choice, so the choice has to come first).
- Impact: CLI and UI show "waiting clarification" at that point, and the UI shows the selection screen.
- Revisit when: It proves confusing in use.

## AUTO-ADR-027: How the browser and the CLI sign in
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M1
- Question: The API needs authentication, but this is a single-user tool on one machine. What is the least that is still safe?
- Context: Plan §1.1 requires loopback binding, a session token, origin restriction and CSRF defence.
- Decision: The service prints a link that works once and becomes an HttpOnly cookie. Sessions live in memory, so a restart signs everyone out. The CLI reads a token from `server.json` in the git-ignored runtime folder; the token dies with the process.
- Alternatives considered: A password (something to store and forget, for no gain locally); persistent sessions (a credential at rest); no auth on loopback (any web page could drive it).
- Impact: After restarting the service you use the new link. Anything that can read your files as your OS user can act as you; this is already a stated limit of local mode.
- Revisit when: Anyone wants to run Mission Control for more than one person.

## AUTO-ADR-028: A Fix request when no implementation passes are left
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M1
- Question: At G5 a reviewer can request a Fix, which runs implementation again. What if all three passes are already used?
- Context: The three-pass limit is an immutable control. Accepting the Fix produced an iteration that blocked, and blocked again after every unblock.
- Decision: Refuse the Fix at the moment it is requested, and say why. The reviewer can approve or cancel.
- Alternatives considered: Granting an extra pass automatically (quietly breaks the limit); accepting and blocking (a dead end).
- Impact: Small. M3 adds manual-fix capture, which gives a third way out.
- Revisit when: M3.

## AUTO-ADR-029: End-to-end tests use the installed Chrome
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M1
- Question: Playwright normally downloads its own browsers. Disk space on this machine is tight (about 3.4 GB free on D:).
- Context: Chrome is already installed, and Playwright can drive it.
- Decision: Run E2E with `channel: 'chrome'`.
- Alternatives considered: Downloading Playwright's Chromium (several hundred MB for no difference in what we test now).
- Impact: E2E needs Chrome present. CI would install it or switch the channel.
- Revisit when: We set up CI, or need Firefox or WebKit coverage.

## AUTO-ADR-030: Confirming a GitLab change
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M2
- Question: The plan wants a preview and a confirmation before anything is created in GitLab. What exactly is being confirmed, given GitLab can change between the two clicks?
- Context: Plan §2.2. A run can also die halfway.
- Decision: The preview has a hash. Confirming sends that hash, the engine reads GitLab again, and it refuses to act if the plan would now be different. After a failure you preview again, see what is left, and confirm that.
- Alternatives considered: Confirming by a yes/no flag (could create things nobody saw); locking the preview server-side (does not notice changes made in GitLab itself).
- Impact: Occasionally you are asked to look at a preview twice. There is no separate "resume" operation to get wrong.
- Revisit when: Real use shows the extra preview is annoying.

## AUTO-ADR-031: What we are allowed to change on a GitLab project
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M2
- Question: When a product already has repositories, should Mission Control fix their default branch or protection to match the workflow?
- Context: Plan §2.2 says never change unrelated settings on bound projects, and to show a proposal when the default branch differs.
- Decision: Only projects that Mission Control created get branches and protection set. A bound project is recorded and never modified; differences are shown as proposals for a person to act on. In created projects, `main` accepts merges by Maintainers and no pushes, and `master` accepts neither.
- Alternatives considered: Offering a "fix it for me" button (one wrong click on a live repository is expensive).
- Impact: Binding an old project may leave you with a short to-do list in GitLab.
- Revisit when: Brownfield flow is built in M6.

## AUTO-ADR-032: Where the GitLab token is entered
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M2
- Question: Should the UI have a field for the GitLab token?
- Context: The token must live in the OS credential store and must not reach logs or files. It is the most valuable secret this tool touches.
- Decision: No field. `node scripts/gitlab-token.mjs <url>` stores it with hidden input. Tokens are stored per GitLab origin and only sent to that origin, including when GitLab's own responses name a clone URL.
- Alternatives considered: A password field in the UI (puts the token through the browser and the API); an environment variable (ends up in shell history and child processes).
- Impact: One terminal command, once per GitLab instance.
- Revisit when: A settings screen is built in M6.

## AUTO-ADR-033: What a guideline edit invalidates
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M2
- Question: The plan says affected guideline changes invalidate approvals. Which approvals are "affected"?
- Context: Plan §1.4, §1.5, AC-09. Every gate approves the output of specific phases, and every phase loads specific folders.
- Decision: A gate is affected if a file in `global/` or in one of its own phases' folders changed, was added or was removed. Affected approved gates are listed together for one re-approval or a Fix. Skipped gates are not re-opened.
- Alternatives considered: Invalidating every approval on any change (a typo in the planning guideline would reopen requirements); invalidating nothing until the next gate (work would continue under rules nobody approved).
- Impact: Editing something in `global/` reopens every approved gate of every active iteration.
- Revisit when: That proves too blunt for global files.

## AUTO-ADR-034: Live runs are off unless the service is started for them
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M3
- Question: Once real phases exist, what stops somebody from spending money and running agents by accident?
- Context: Plan §4, §10. Live phases call a paid model and run code on the host.
- Decision: The service offers live iterations only when started with `--live`, and each iteration is simulated unless the person picks Live when creating it. Every model call has a budget and a timeout.
- Alternatives considered: Live by default (a demo click would cost money); replacing the simulated flow (it is still the cheapest way to show or test the gates).
- Impact: Two deliberate steps before anything costs anything. Existing iterations stay simulated.
- Revisit when: Live mode is the normal way the product is used.

## AUTO-ADR-035: Work packages are part of the planning document
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M3
- Question: Where does the split of work into packages and allowed paths live, so that what runs is what was approved?
- Context: Plan §4.2, §4.3, G4.
- Decision: The packages are a fenced JSON block inside the planning document. G4 approves that document by hash, and implementation parses the approved text.
- Alternatives considered: A separate file (a second thing to hash and keep in step); deriving packages at implementation time (nobody would have approved them).
- Impact: Changing a package or its paths means a new planning document and a new G4.
- Revisit when: M5 needs scheduling data that does not belong in a reviewed document.

## AUTO-ADR-036: A person decides which commands verify the code
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M3
- Question: Who chooses the build and test commands for a repository?
- Context: Plan §4.4. If an agent chooses its own checks, it can choose checks that pass.
- Decision: Repositories and check commands come from a per-workspace JSON file in the data directory, written by a person. Nothing an agent produces is read as configuration. A repository with no checks blocks verification.
- Alternatives considered: Detecting `npm test` or `mvn verify` (the agent can edit what those do, and silence about missing tests looks like success); letting the plan name them (the plan is model output).
- Impact: One file to write per workspace. The commands still execute agent-written code, unsandboxed.
- Revisit when: There is a settings screen, or checks move into a container.

## AUTO-ADR-037: The engine opens the merge request and never merges it
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M3
- Question: After G5, does the system merge?
- Context: Plan §2.3, §6. GitLab Free has no approval rules to lean on.
- Decision: After G5 the engine pushes the exact verified commit, without force, finds or creates the merge request, and blocks until a person has merged it and the pipeline for that commit is green.
- Alternatives considered: Auto-merge on green (removes the last human look at what lands on main); not opening the request at all (more manual work for no added safety).
- Impact: Every live iteration ends with a person merging in GitLab.
- Revisit when: M4 defines coordinated merges across repositories.

## AUTO-ADR-038: A manual fix is a push to the iteration branch
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M3
- Question: After the unattended passes are used up, how does a person's fix get into the iteration?
- Context: Plan §4.5, AC-13. The iteration branch lives in a bare repository in the data directory until G5.
- Decision: The person clones that repository, commits and pushes to the iteration branch, then presses "I pushed a fix". Verification reads the branch again. Pressing the button does not itself count as anything.
- Alternatives considered: Pasting a patch into the UI (awkward, loses authorship); pushing to GitLab first (would publish before G5).
- Impact: The person needs git and access to the machine running the service.
- Revisit when: The service runs somewhere other than the person's machine.

## AUTO-ADR-039: Unchanged code cannot pass a convergence check it already failed
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M3
- Question: Spec Kit's converge appends missing work to tasks.md. What does it mean when a later run appends nothing?
- Context: On a real run it meant "that gap is already listed", and reading it as "nothing is missing" passed incomplete code.
- Decision: Converge must also return the list of work still missing. In addition, the engine remembers the code converge failed; while the content is identical (empty commits included), verification fails without asking the model again.
- Alternatives considered: Trusting the appended text alone (the bug); asking again each time (a model asked often enough will eventually say yes).
- Impact: After a convergence failure, only a real change can lead to a pass. A wrong "missing" verdict needs a person.
- Revisit when: A person needs a way to overrule a convergence finding.

## AUTO-ADR-040: Spec Kit's plan step may write interface contracts
- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M3
- Question: Spec Kit 1.5.1's plan step writes files under `contracts/` with names it chooses. The artifact map only allowed named files.
- Context: Plan §3.3, AC-14. Found on a real run; every plan with an interface was being rejected.
- Decision: `artifact-map.yaml` can declare a folder for a step. Only flat files with document extensions are accepted there, each becoming its own artifact through the coordinator.
- Alternatives considered: Telling the model not to write contracts (fights the pinned tool); allowing the whole feature directory (gives up the allowlist).
- Impact: New Spec Kit outputs still have to be added deliberately.
- Revisit when: The pinned Spec Kit version changes.

## AUTO-ADR-041: Releases use their own GitLab token

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M4
- Question: Can the token that provisions projects also create tags and publish releases?
- Context: The plan keeps GitLab identities separated by what they may do, and agents must never hold a release token.
- Decision: A second credential-store entry, `gitlab-release:<origin>`, stored with `gitlab-token.mjs --release`. There is no fallback to the provisioning token.
- Alternatives considered: One token for everything (simpler, but a leak of the everyday token could publish a release). Falling back when the release token is missing (the separation would silently disappear).
- Impact: One more setup step before the first release. To reverse, point `releaseTokenFor` at the other entry.
- Revisit when: The target GitLab offers project access tokens scoped finely enough to issue per role automatically.

## AUTO-ADR-042: The release profile is a file, frozen when the release is authorized

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M4
- Question: Where does "which pipeline jobs must pass" come from, and what if it changes mid-release?
- Context: Plan 7.2 requires a versioned profile shown before authorization, and forbids dropping a failing job by relabeling it optional.
- Decision: A person writes `config/releases/<workspace>.json`. Its contents are shown to the approver, included in the hash they confirm, and copied into the release when it is authorized. Later edits apply to later releases.
- Alternatives considered: Reading it live (an edit could unblock a red release). Inferring jobs from `.gitlab-ci.yml` (whoever edits CI would also define what counts as proof).
- Impact: Fixing a wrong profile means canceling the release and authorizing a new one.
- Revisit when: Mission Control gets an editor for workspace settings that records who changed what.

## AUTO-ADR-043: Each release gets its own documents branch

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M4
- Question: What happens to the documents of a canceled release when the same version is authorized again?
- Context: A canceled release does not use up its version, and it may already have opened or merged a documents merge request. Nothing is deleted automatically.
- Decision: The branch is `feature-agentic/release-<version>-<release id>`. Commits merged from a canceled release's branch are recognised as the engine's own, but do not by themselves count as something to release.
- Alternatives considered: One branch per version (blocked forever on the old documents). Deleting the old branch on cancel (destructive, and does nothing once it is merged).
- Impact: A canceled release can leave an open merge request behind for a person to close.
- Revisit when: Cancellation grows a step that closes the merge requests it opened.

## AUTO-ADR-044: A first release is measured from `master`

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M4
- Question: What is the baseline of a repository that has never been in a published release?
- Context: Plan 7.1 says the approved initial or brownfield baseline. Provisioning creates `master` as an empty anchor commit and `main` from it.
- Decision: Head of `master`. After that, the commit recorded for that repository by the last published release.
- Alternatives considered: The root commit of `main` (wrong for adopted repositories). Asking the approver to type a SHA (easy to get wrong, and unnecessary for provisioned projects).
- Impact: Adopted repositories need `master` to point at their approved baseline.
- Revisit when: Brownfield intake records an approved baseline commit of its own.

## AUTO-ADR-045: DOCX files are written by a small in-repo writer

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M4
- Question: How are the release documents turned into DOCX deterministically?
- Context: Published checksums only mean something if the same facts give the same bytes. The documents use headings, paragraphs and bullets only.
- Decision: About 90 lines over `node:zlib`, with fixed part order and no timestamps.
- Alternatives considered: A DOCX library (large dependency, stamps the current time by default). Pandoc (another program to install and pin).
- Impact: No tables or images in release documents for now.
- Revisit when: A document needs formatting the writer does not have.

## AUTO-ADR-046: Work packages run in parallel only when their allowed paths cannot overlap

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M5
- Question: When is it safe to let two coding agents work at the same time on one iteration?
- Context: Every work package already declares the paths it may write, and the engine already rejects work outside them (plan §4.3). Nothing told the engine whether two declarations could meet.
- Decision: Compare the fixed leading folders of the declared patterns. If one is a prefix of the other, the packages take turns. Otherwise they may run together, three at most per iteration. Agents work in their own scratch checkouts and the engine commits their results one at a time.
- Alternatives considered:
  - Exact glob intersection: more parallelism, but hard to get right, and a mistake means two agents editing one file.
  - A git worktree and merge per package: merge conflicts would then need an agent or a person to resolve them.
- Impact: Some packages that would have been safe together will wait for each other. A plan that splits work by folder gets the most out of it. The worker count is one option on the implementation runner.
- Revisit when: Real plans show packages waiting often for no good reason.

## AUTO-ADR-047: An iteration may spend $10 on agents before a person is asked

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M5
- Question: What bounds the total cost of one iteration, now that several agents can run for it?
- Context: There was a cap per agent run (`--live-budget`) but none on how many runs an iteration could have. The plan requires bounded budgets.
- Decision: Record the cost of every run. Before starting an agent, compare the iteration's total with its limit ($10 by default, `--iteration-budget`). At or over the limit the iteration blocks. Only an owner or approver can raise it, the same people who can approve a gate.
- Alternatives considered:
  - Kill running agents when the limit is crossed: throws away work that is already paid for.
  - Let operators raise the limit: spending more money is an approval, and operators cannot approve.
- Impact: The limit can be overshot by the runs already going. Raising it is in the audit log.
- Revisit when: There is real data on what a normal feature costs.

## AUTO-ADR-048: The same failure twice in a row ends the retries

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M5
- Question: A phase may be tried three times. Is the third try worth paying for when the first two failed identically?
- Context: AC-44 asks for bounded retries. In live mode every retry can cost money.
- Decision: If the last two attempts of a live phase failed with the same message, block and show the message. Different failures still get all three attempts. Unblocking starts a fresh set.
- Alternatives considered:
  - Always use all three: simpler, and pays a third time for a failure that is very likely permanent.
  - Classify errors as transient or permanent: needs a list that will always be incomplete.
- Impact: A transient error that happens to repeat word for word needs one click to continue.
- Revisit when: People report unblocking the same transient error often.

## AUTO-ADR-049: The writer lease is a branch on the shared remote, and it does not expire

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M5
- Question: How do two computers agree which of them may write to a workspace, when there is no shared server besides GitLab?
- Context: AC-47 says a second writer host must not mutate a workspace without a verified handoff or lease. The only thing both computers can reach is the workspace's git remote.
- Decision: Keep the lease as the newest commit on `agentic-lease/<workspace>`, advanced only by fast-forward push. Git servers apply that atomically, so of two computers asking at once only one succeeds. If the remote cannot be read, treat the lease as not held by us. There is no timeout.
- Alternatives considered:
  - A lock file or a journal row: each computer has its own, so they would never see each other's.
  - A lease with a timeout: a slow or sleeping laptop could wake up and write after another computer had taken over.
- Impact: A lost computer leaves a stuck lease, which a person clears by deleting the branch. The token needs permission to push that branch.
- Revisit when: The target GitLab's push rules refuse the branch, or a shared coordination service exists.

## AUTO-ADR-050: A handoff is a file plus a branch, and only the owner can import one

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M5
- Question: What exactly moves when an iteration changes computers, and who may bring it in?
- Context: AC-24 asks for import and resume through the UI without transferring private session data. Code is not published to the feature branch before G5.
- Decision: Code is pushed to `agentic-handoff/<iteration>`. State, documents, attempts and spending go in a JSON file, which records the exact commit and carries no remote URLs or credentials. The file includes gate approvals and nothing in it proves who gave them, so importing is owner only and the UI says so.
- Alternatives considered:
  - Sign the file: needs key distribution between the computers, which is more setup than v1 justifies.
  - Drop all approvals on import: safe, but a person would have to re-approve G1 to G4 for work they already reviewed.
  - Allow operators to import: they could give themselves approvals by editing the file.
- Impact: The owner trusts the file they import. If handoffs between people who do not trust each other become a need, the file has to be signed.
- Revisit when: Handoffs cross teams, or remote multi-user mode is built.

## AUTO-ADR-051: When a defect fix may leave stages out

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M6
- Question: The plan says a person confirms the "minimal flow" for a defect. Which stages can that leave out, and on whose word?
- Context: §6 asks for an impact analysis that classifies specification and architecture as affected or not, followed by human confirmation. G5 and the security controls can never be skipped.
- Decision: Only the specification and architecture stages can be left out, only at G1, and only if the assessment says that stage is unaffected. Leaving out architecture also needs a completed iteration in the same workspace whose approved architecture can be kept. The skipped gates are recorded as "not needed" with the assessment's reason.
- Alternatives considered:
  - Let the person leave out anything: a wrong click could skip work the defect plainly needs.
  - Let the agent decide alone: the plan requires human confirmation.
  - Always run everything: a one-line fix would need five approvals.
- Impact: A defect the agent misjudges as unaffected can still be run in full, because the boxes are unticked by default. A defect the agent marks as affected cannot be shortened; request a fix at G1 to get a new assessment.
- Revisit when: Real defect runs show the assessment is too cautious or too loose.

## AUTO-ADR-052: Brownfield gets its own gate, G0

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M6
- Question: The plan wants "one consolidated baseline approval" before requirements, but its gates are numbered G1 to G5.
- Context: §6. Discovery must be read-only and must distinguish verified facts from inferred ones.
- Decision: Add a discovery phase and a mandatory gate G0 that exist only in the Brownfield flow. Four read-only agents look at the exact base commits. If the existing application uses a database other than Oracle, G0 can only be approved with a comment naming the migration or compatibility plan.
- Alternatives considered:
  - Fold the baseline into G1: the approver would be judging requirements and a description of the old system in one click.
  - Renumber the gates for Brownfield: G5 would stop meaning the same thing in every flow.
- Impact: G1 to G5 keep their meaning. Code that lists gates has to know about G0.
- Revisit when: Baselines turn out too large to review in one sitting.

## AUTO-ADR-053: Agent configuration found in a repository is renamed before an agent starts

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M6
- Question: Application repositories often contain `CLAUDE.md`, `.claude/` or `.mcp.json`. Claude Code loads these by name. What should our agents do with them?
- Context: AC-30: untrusted repository instructions cannot override policy. Tested on Claude Code 2.1.351: both a root and a nested `CLAUDE.md` reach a headless agent.
- Decision: In discovery, implementation and verification, rename these files to `<name>.from-repository` in the agent's checkout, and put them back before the result is read. Agents can read them as ordinary files. Untrusted runs also get no Skill tool, and refuse to start if configuration is still present.
- Alternatives considered:
  - Refuse such repositories: many real repositories would be unusable.
  - Delete the files from the checkout: Brownfield discovery should be able to report on them.
  - Tell the agent in the prompt to ignore them: a request is not a control.
- Impact: A team's own `CLAUDE.md` conventions are not applied automatically. Conventions that should bind our agents belong in `guidelines/`.
- Revisit when: There is a reviewed way to approve a specific repository's instructions by hash.

## AUTO-ADR-054: The last published release is read from GitLab

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M6
- Question: A second computer has an empty journal. Where does it learn the last version and the commits that release was made from?
- Context: §7.1 defines the baseline as the last published manifest's commit for each repository. The manifest is already uploaded to the orchestration project with every release.
- Decision: Look at the GitLab releases of the orchestration project as well as the local journal. If the newest was made elsewhere, take the baselines from its `release-manifest.json`. If that file is missing or names other projects, block and say so.
- Alternatives considered:
  - Carry release history in the handoff file: a computer that never received a handoff would still be wrong.
  - Infer baselines from tags: an unchanged repository has no tag for that release.
  - Fall back to `master` when the manifest is missing: it would propose re-releasing everything.
- Impact: Preview makes one or two more API calls. Anyone who can write to that package registry can influence the next baseline; the approver still sees and confirms the scope.
- Revisit when: Manifests are signed, or the package registry is shared with less trusted users.

## AUTO-ADR-055: "Merged" means the verified commit came with the merge request

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: M6
- Question: The merge phase finds its merge request by branch name. Branch names repeat, because iteration numbers are per computer.
- Context: A test showed an iteration reported as merged on the strength of an older merged request with the same branch name and a green pipeline for the unmerged push.
- Decision: A merged request counts only if its commit list contains the exact verified commit. Otherwise a new merge request is opened.
- Alternatives considered:
  - Make branch names unique with a random suffix: also sensible, but it changes a naming convention the plan specifies and existing iterations would not match.
  - Check whether the commit is reachable from main: squash merges would never count.
- Impact: One extra API call per merged request checked. Squash merges still work, because GitLab keeps the original commits on the merge request.
- Revisit when: Iteration ids become unique across computers.

## AUTO-ADR-056: CLAUDE.md and AGENTS.md arrive in the merge request

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: after M6
- Question: The plan wants both files in every application repository (AC-04). When do they get there, and by whose hand?
- Context: Application repositories are only written to on an iteration branch, and only reach `main` through a merge request a person merges. Teams often have their own versions of these files.
- Decision: After the work packages finish, the engine adds whichever of the two files is missing as a commit of its own on the iteration branch, only in repositories the iteration changed. An existing file, in any capitalisation, is never touched. Nothing is added until the workspace has an orchestration project to point at.
- Alternatives considered:
  - Push them when the projects are provisioned: nobody would review them, and it needs a direct write to a protected branch.
  - Let the implementation agent write them: they are instructions to future agents, so an agent should not author them.
- Impact: The first merge request per repository has two extra files in it. Reverse it by deleting them; they are not re-added while present.
- Revisit when: A team wants the files absent. That needs an opt-out, because deleting them makes the next iteration add them again.

## AUTO-ADR-057: The requirements checklist is written during planning

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: after M6
- Question: AC-48 wants Spec Kit's checklist step. Where in the flow does it run, and who reads the result?
- Context: The step tests the requirements, not the code. The last moment a person can act on that cheaply is before they approve the plan.
- Decision: Run it between plan and tasks, capped at 15 items, and show it in the document approved at G4. Unticked items do not block by themselves.
- Alternatives considered:
  - Run it before G2: the plan is one of the step's inputs.
  - Block G4 until every box is ticked: the items are questions for a reviewer, and analysis already blocks on anything critical.
- Impact: One more agent call per planning run, about one US cent on the cheapest model.
- Revisit when: Reviewers routinely ignore the list.

## AUTO-ADR-058: Containers for check commands are opt-in per repository

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: after M6
- Question: Check commands execute code from the repository and from agents (risk R1). Should they always run in a container?
- Context: Many PCs have no working container runtime, including this one on the day. Most real check commands also need dependencies, so an image and a network choice have to come from a person.
- Decision: A repository can name a runtime, an image and `none` or `bridge` networking. Only the checkout is mounted and capabilities are dropped. A runtime that cannot start blocks the iteration; there is never a silent fallback to the host.
- Alternatives considered:
  - Require containers for all live work: nobody without Docker could try the product, and the sandbox approval already assumes trusted repositories.
  - Fall back to the host with a warning: the one time it matters is the time the warning is not read.
- Impact: R1 can be closed per repository today. Verified with podman 4.9 on Ubuntu; Docker Desktop on Windows is still unverified.
- Revisit when: Production use is considered. It should then probably be required.

## AUTO-ADR-059: A blocker can be answered

- Status: Accepted (auto-default)
- Date: 2026-12-17 · Milestone: after M6
- Question: A real run stopped at planning with "Owner must answer" (which Node version to target). The only actions were to rerun the same phase unchanged or cancel.
- Context: Fix comments at a gate already reach the rerun of their target phase. A blocked phase has no gate to comment at.
- Decision: Unblocking takes an optional answer. It is recorded with who gave it and passed to every phase that had stopped, the same way a Fix comment is.
- Alternatives considered:
  - Send the iteration back to clarification: redoes approved work for what is often a one-line decision.
  - Let critical analysis findings through to G4 so Fix can be used: a plan known to be wrong would become approvable.
- Impact: One optional field in the API, the UI and `dc unblock --note`. The specification document itself is not edited by the answer.
- Revisit when: Answers need to outlive the phase they were given to.

## AUTO-ADR-060: One pasted token serves as both the working and the release token

- Status: Accepted (auto-default)
- Date: 2026-12-18 · Milestone: after M6
- Question: The sandbox run needed two GitLab tokens (one opens merge requests, one tags and publishes). One token was pasted and not labelled.
- Context: The owner said it is only a test token on an account they do not otherwise use, and that they will rotate it afterwards. The code stores two entries but does not check that they differ.
- Decision: The one token is stored under both names, in the OS credential store only. For this run the release token is therefore not separate from the working token.
- Alternatives considered:
  - Ask for a second token: against the no-questions rule, and the owner had already said how the token would be handled.
  - Store it only as the working token: the release could not have run, and a real release was the point of the run.
- Impact: The separation between working and release credentials (AC-51) is **not** shown by the real run. The token is rotated by the owner afterwards.
- Revisit when: Before any use beyond the sandbox. Use two tokens, ideally for two different accounts.

## AUTO-ADR-061: Release tags are protected just before they are created

- Status: Accepted (auto-default)
- Date: 2026-12-18 · Milestone: after M6
- Question: Plan 7.3 asks for protected `v<version>` tags. The first real release left both tags unprotected. Where should the protection be applied?
- Context: Tags do not exist at provisioning time, and provisioning leaves projects it did not create alone. A pattern such as `v*` covers every future tag. GitLab Free supports protected tags.
- Decision: In each repository that is about to get its first tag, protect `v*` so that only Maintainers may create matching tags. A wider existing protection is replaced by the narrower one. If the protection cannot be made, no tag is created and the release says why.
- Alternatives considered:
  - Protect at provisioning: misses projects that were only bound, and changes the confirmed preview.
  - Only report it in the UI: a control that is described but not enforced.
- Impact: One extra call per repository on its first release. A release into a bound project narrows that project's `v*` protection if it was wider. Checked against the real API.
- Revisit when: A project legitimately needs a different tag protection (for example a pattern other than `v*`).

## AUTO-ADR-062: The convergence reviewer is told which files the iteration changed

- Status: Accepted (auto-default)
- Date: 2026-12-18 · Milestone: after M6
- Question: Against a real repository the reviewer blamed the iteration for files that were already there, and for the context files the engine adds. Three passes were wasted each time.
- Context: The reviewer saw a whole checkout with no way to tell new from existing.
- Decision: The prompt now lists the files changed against the base branch (name and status), says every other file was already in the repository, and says never to report `CLAUDE.md` or `AGENTS.md` added by the engine.
- Alternatives considered:
  - Show a diff instead: large for real changes, and the reviewer needs the whole files for context anyway.
  - Filter findings after the fact: the reviewer's words are not reliably matched to files.
- Impact: Fewer wasted passes. A genuine problem in an existing file is no longer something the reviewer is asked to raise.
- Revisit when: A change legitimately has to touch a file that was already there and the reviewer should weigh it.

## AUTO-ADR-063: A manual fix can be made in GitLab's editor, and Mission Control notices it

- Status: Accepted (auto-default)
- Date: 2026-12-18 · Milestone: after M6
- Question: A manual fix meant cloning a folder on the engine's PC, because the branch is not on GitLab until after G5. How should a person fix code from a browser?
- Context: The owner asked for GitLab's editor to open on the failing file and for commits made there to be noticed by Mission Control.
- Decision: A person presses **Publish the branch to GitLab**, which pushes the iteration branch (never the base branch, never forced). The panel then links to the editor for each changed file, the one named in the failure first. Every five seconds the panel compares GitLab's branch with the engine's copy. A new commit is shown, and **Bring in the commits and verify** fast-forwards the engine's branch and starts verification. Histories that have split are never merged: nothing changes and the person is told.
- Alternatives considered:
  - Publish automatically when the manual fix starts: sends code that failed its checks to a remote without anyone choosing it.
  - Verify automatically on every new commit: the web editor makes one commit per save, so verification would start in the middle of an edit.
  - Merge diverged histories: could hide a person's change under an agent's.
- Impact: Works only when the remote is an http(s) address; a local-path remote keeps the old instructions. Publishing and bringing in are recorded with who did them and which commits arrived.
- Revisit when: Verification should start by itself after a quiet period, or fixes need to be made on a branch other than the iteration's.

## AUTO-ADR-064: The specification and planning agents are shown the existing code

- Status: Accepted (auto-default)
- Date: 2026-12-18 · Milestone: after M6
- Question: In real runs the specification and planning stages kept stopping with "the target file is not in the repository", although the file was on `main`. Should they be shown the code?
- Context: Only discovery and implementation had a checkout. The other agents work in an empty folder and see only text. A real defect fix and a real brownfield iteration each needed two owner answers for that reason alone.
- Decision: Every agent run in the requirements, specification, clarification, planning and tasks stages gets the file list of each configured repository's base branch, and the contents of small text files, in a data block. Limits: 300 file names per repository, 6,000 characters per file, 24,000 characters in all. Binary files, files with credential-like names (`.env`, keys, certificates, anything with "secret" or "credential") and files over the limits are listed by name and marked "not shown". A repository that cannot be read is reported as unreadable, not as empty, and never stops the stage.
- Alternatives considered:
  - Give these agents read access to a checkout: more flexible, but a whole repository then reaches an agent that is not meant to browse, and it needs a worktree per stage.
  - Show whole files without limits: cost and prompt size grow with the repository.
  - Keep asking the owner to confirm that a file exists: what happened in both real runs.
- Impact: One more read of the cloned repository per stage, no network after the first clone. File contents are untrusted data and are fenced like every other input. A repository larger than the limits is only partly shown, which the agents are told.
- Revisit when: Repositories are large enough that the first 300 names miss the relevant folder. A search or a per-folder view would be next.

## AUTO-ADR-065: The engine reads generated code for the API, coding, logging and frontend rules

- Status: Accepted (auto-default)
- Date: 2026-12-18 · Milestone: after M6
- Question: AC-58 to AC-64 were guideline text only. How much can the engine decide by itself?
- Context: The plan says the engine verifies deterministic facts (API inventory, route and security evidence, dependency rules) and a reviewer judges meaning. Verification already ran a few static rules (secrets, other databases).
- Decision: Verification now also reads the repository at the verified commit and fails the iteration with a plain finding for each of these. Backend: every controller route is in `artifacts/product/api/api-inventory.csv` (header `s.no,api,security`, rows sorted by the API column, serial numbers 1..n, Basic Auth for business routes) and in an OpenAPI file under `artifacts/product/api/`; each OpenAPI operation has an `x-audience` of frontend, internal, partner or public, frontend-exclusive URLs are unversioned and the others start with `/api/v<n>/`; Spring Security uses `httpBasic`; constructor injection, `@Valid` on request bodies, no concatenated queries, no empty catch; no `RestTemplate` or raw connections, `RestClient` with timeouts, and an explicit virtual-thread setting; SLF4J only with no secret in log arguments; actuator and OpenTelemetry or micrometer-tracing in the build. Frontend: strict TypeScript, exact react and typescript versions, lint and typecheck scripts, a dependency rule, colours only in token files, network calls only in `src/api/`, no credentials in the bundle or browser storage. The implementation guideline lists the same rules so agents are told before they are checked.
- Alternatives considered:
  - Leave them to the reviewer agent: it can be wrong about a fact the engine can read.
  - Parse Java properly: needs a Java toolchain in the engine. The text patterns are cheap and name the file, at the price of some misses and some false alarms.
  - Put the inventory in the orchestration project: the inventory would then not travel with the code that a merge request reviews.
- Impact: Generated backends must follow the inventory and `x-audience` conventions, which are this decision and not in the plan's wording. A project that legitimately differs has to change the rule or the code. The rules ran only on test repositories, not on a real generated application.
- Revisit when: A real generated backend shows false alarms, or the release step should re-check the inventory.

## AUTO-ADR-066: After a merge, wait for the pipeline instead of asking for another unblock

- Status: Accepted (auto-default)
- Date: 2026-12-18 · Milestone: after M6
- Question: Every real iteration stopped with "merged, but the pipeline is running" and needed a second Unblock.
- Context: A person's merge is the decision. Waiting for CI to finish is not one.
- Decision: Once the merge request is merged, the merge phase checks the pipeline every 10 seconds for up to 3 minutes. It stops waiting if the phase is stopped. A failed, canceled or skipped pipeline does not wait. A merge request that is still open never waits. After three minutes it blocks as before.
- Alternatives considered:
  - Poll indefinitely: a pipeline stuck waiting for a runner would hold the phase and its lease with nobody told.
  - A background re-check by the engine: needs a read-only check that does not write journal events each time.
- Impact: The merge phase can now take up to three minutes while the lease is held.
- Revisit when: CI on `main` regularly takes longer than three minutes.

## AUTO-ADR-067: Report an existing release tag when the release is proposed

- Status: Accepted (auto-default)
- Date: 2026-12-18 · Milestone: after M6
- Question: A tag of the proposed name made by hand was found only at the TAGGING step, after the release documents were merged.
- Context: Execution already refuses to move a tag that is not ours. A release that cannot be tagged should not get as far as merging documents.
- Decision: The preview looks for a tag `v<version>` in each project that will be tagged (changed projects and the orchestration project) and lists any it finds as a problem, with the commit it points at. Authorization refuses while any problem is listed.
- Alternatives considered:
  - Check only when tagging, as before: the documents of a doomed release end up on `main`.
  - Also refuse when `main` is red at proposal time: the pipeline for the newest commit may still be running, so this would refuse good releases. The pipeline gate stays where it is.
- Impact: One more GitLab call per tagged project when a release is previewed.
- Revisit when: Versions are proposed in a way that makes a collision normal, for example several computers proposing at once.


## AUTO-ADR-068: Oracle readiness becomes READY only after a check a person configured has passed

- Status: Accepted (auto-default)
- Date: 2026-12-18 · Milestone: after M6
- Question: Oracle readiness could never leave BLOCKED ("no connection or migration test has run"), so backend work could never be verified in a real workspace.
- Context: The plan says to block database-dependent work until Oracle access is proven, to keep credentials out of Mission Control, and never to provision licensed Oracle or touch a production schema. So Mission Control must not hold the connection details itself.
- Decision: A workspace's live configuration may name an `oracle_check` command (program and arguments), written by a person. "Run the Oracle check" (owner or operator, button on the readiness panel, `POST /workspaces/:id/database/check`) runs it with the same minimal environment as the build checks, a 20 minute limit, and its output with credential-like text removed. Exit code 0 stores a pass, anything else a failure with the end of the output as the reason. READY needs a passing result for the profile that is linked now; changing the profile makes the old result worthless. Every run is an `oracle.checked` event with who ran it and whether it passed. The result is not part of a handoff, because it describes this computer's access.
- Alternatives considered:
  - Mission Control connects to Oracle itself: it would have to hold credentials, which the plan forbids.
  - A "mark as ready" button: nothing would be proven, and a person could mark production ready by mistake.
  - Run the check automatically before every backend verification: each run can take minutes (a container start), so it stays a deliberate action.
- Impact: Without an `oracle_check` command the answer is still BLOCKED, with the reason "No Oracle check command is configured". Backend iterations need a READY workspace as before.
- Revisit when: Checks need to run on a schedule, or readiness has to expire after some time.

## AUTO-ADR-069: What the first real backend run taught the checks

- Status: Accepted (auto-default)
- Date: 2026-12-18 · Milestone: after M6
- Question: The first real backend iteration against Oracle Free failed in ways that were the checks' fault or the instructions' fault, not the agent's alone.
- Context: Three things came out of run I-0008 (31 calls, Claude Sonnet, $5.06). (1) The check for "a database other than Oracle" read a pom that the rule itself had put there: the Maven enforcer rule that forbids H2, PostgreSQL and the rest names them. (2) The default limit of 15 minutes per check is shorter than an Oracle container start (about six minutes) plus a first Maven download, and the agent's tests started more than one container. (3) The agent's tests started one container per test class, and Spring reused a context bound to a container that was already stopped (ORA-12541).
- Decision: The database finding ignores XML comments and `bannedDependencies` blocks, and still finds a real dependency next to them. Each repository in the live configuration may set `timeout_minutes` (up to 120, default 15) for its checks. The implementation guideline now says that database tests share one Oracle container for the whole run and why.
- Alternatives considered:
  - Drop the database finding for poms: it is the only thing that stops an H2 dependency in a backend.
  - One global longer limit: frontend checks that hang would then hold a lease for an hour.
  - Reuse the Oracle container across runs: the plan wants isolated, synthetic test data per run.
- Impact: Backend workspaces with Oracle tests should set `timeout_minutes` to about 30.
- Revisit when: The check for other databases needs to understand Gradle ban rules, or Oracle starts faster.

## AUTO-ADR-070: A setting that makes approval wait until the gate's documents were read, kept by the service

- Status: Accepted (auto-default)
- Date: 2026-12-18 · Milestone: after M6
- Question: Should Approve be disabled until every document of a gate has been viewed, and should that be a setting?
- Context: The gate dialog showed ticks for documents already viewed, but only in the browser, so nothing could rely on them. People differ: a team that wants a record of reading, and a person approving a tiny change they wrote themselves. The Settings screen was read-only.
- Decision: The first owner-changeable setting, "Read every document of a gate before approving", off by default. It lives in the service (journal table `preferences`), is changed only by an owner, and each change is an event (`settings.changed`) with who and the old value. When on, the service refuses to approve a gate until each document the gate covers has been read in the form it has now. Showing the document in the gate dialog calls the service, which records who read which content hash (`gate.document_viewed`). A changed document has a new hash and must be read again. The dialog keeps Approve off and names what is left, and the command line has `dc read <iteration>` which prints the documents and counts as reading them. Requesting a fix and skipping are not held back. Gate rules, limits and the other immutable controls stay in `policy.yaml` and cannot be changed from here.
- Alternatives considered:
  - Disable the button in the browser only: the command line and the API would ignore it, so it would look like a control and not be one.
  - Require reading per person: two approvers would each have to read; a gate has one decision-maker, and who read what is in the events anyway.
  - Make it a policy.yaml switch: a restart and file edit for something people want to try out.
  - Record a time spent reading: easy to game, not obviously better evidence.
- Impact: With the setting on, a gate whose documents cannot be shown (for example the service cannot read the file) cannot be approved until they can. Turning it off needs an owner.
- Revisit when: Other settings appear and the Settings screen needs a save-all model, or reading has to be proven stronger than "was shown".

## AUTO-ADR-071: Limits and the review rule at two levels: global defaults and per-iteration values

- Status: Accepted (auto-default)
- Date: 2026-12-19 · Milestone: after M6
- Question: Spending per iteration, unattended passes, attempts at a failing phase and the reading rule were fixed by a command-line flag or `policy.yaml`. Should they be editable, globally and when an iteration starts?
- Context: The plan fixes the unattended pass limit as an immutable control. The attempts limit is a policy default the loader allows up to 10. Spending was a start-up flag.
- Decision: These four are global defaults an owner changes on the Settings screen (or `dc settings`), stored in the journal, each change an event listing what was and what is now. A stored value that the policy no longer allows is ignored. The ceilings: passes cannot exceed the value in `policy.yaml` (so they can be lowered, never raised past the immutable control), attempts up to 10, spending between 0.50 and 1000 dollars. When an iteration starts, the wizard (or `dc new-iteration --budget --passes --attempts --require-read`) shows the global values and the person may change them; the iteration keeps the resolved values for its whole life and the creation event records which ones differ. A later change of the defaults never reaches a started iteration. Anyone who may create an iteration may choose its values, within the same bounds. The gate rules, the G5 and G3 non-skippability and everything else immutable stay out of reach.
- Alternatives considered:
  - Per-iteration values editable after the start: a person could raise the limit of a run that is already failing and spending, which is what the budget check exists to stop. Raising the budget during a run is still done with the existing "raise budget" decision.
  - Only owners may choose per-iteration values: the plan has operators create iterations, and the bounds are the same, so it would only slow them down.
  - Let passes go above the policy: that would weaken an immutable control.
- Impact: An operator can start an iteration with a larger spending limit than the global default (up to 1000 dollars). If that is not wanted, an owner lowers the ceiling by changing the bound in the code, not a setting.
- Revisit when: Operators should not choose spending, or there are enough settings that they should be grouped into named profiles.

## AUTO-ADR-072: The agent's model, per-run limits and the CI wait become settings too

- Status: Accepted (auto-default)
- Date: 2026-12-19 · Milestone: after M6
- Question: Which other settings make sense at both levels, global and per iteration?
- Context: The model, the per-run spending cap and the per-run time limit were start-up flags for the whole service. The wait for CI after a merge was a constant (3 minutes). A cheap iteration (exploring) and an expensive one (a backend with a database) rarely want the same values.
- Decision: Four more settings, handled exactly like those in AUTO-ADR-071 (global default, copied into the iteration at its start, overridable there, bounded): the Claude model (haiku, sonnet, opus, plus whatever the service was started with), what one agent run may spend (0.10 to 50 dollars), how long one agent run may take (1 to 120 minutes), and how long the merge phase waits for CI on the merged commit before it asks a person to unblock (0 to 30 minutes). The start-up flags `--live-model`, `--live-budget` and `--live-timeout-minutes` remain, and become the starting values. An iteration that started before these settings existed uses the service's values, as before. The request carries the iteration's values to Claude, and a request that names none (a stage with no iteration) keeps the service's.
- Alternatives considered:
  - Also make the Spec Kit version, the policy ceilings, the GitLab base URL and the role settings: they are pinned or immutable controls (plan §0, §2.3) and are not choices of one iteration.
  - Also make the review-gate set (which gates need a person): G3 and G5 must not be skippable, and the others are policy; letting a setting weaken them is the exact thing the immutable controls exist to prevent.
  - Free-text model names: a typo would fail only when the first agent runs; a list prevents it.
- Impact: A per-iteration model or spending change changes cost, not safety: the iteration budget still stops the run. A shorter CI wait makes the merge phase ask a person sooner. Nothing already running changes.
- Revisit when: A new Claude model should appear in the list without a code change (today the list is fixed apart from the starting model).

## AUTO-ADR-073: The convergence check is told which dependencies the engine itself requires

- Status: Accepted (auto-default)
- Date: 2026-12-19 · Milestone: after M6
- Question: A real backend iteration (I-0009) used its three passes on one low finding: the convergence check called `spring-boot-starter-actuator` and `micrometer-tracing` unrequested. The engine's own conformance rules fail a backend without both. Which one is right?
- Context: The plan makes health checks and tracing mandatory for every generated backend (section 5). The convergence skill only reads the specification and the plan, which do not name them. A person who followed the finding by removing the two dependencies made the engine fail the backend for lacking them.
- Decision: The convergence prompt now says the guidelines and the engine's checks require these two dependencies of every backend, so they are never reported as unrequested and nobody is asked to remove or justify them. The conformance rule stays as it is (it is the mandatory control).
- Alternatives considered:
  - Drop the check from conformance: it is a mandatory control of the plan, and a generated backend without health checks is worse than one pass of noise.
  - Add the dependencies to every specification: shifts the engine's own rule onto every requester.
- Impact: One fewer false finding for every backend. The memo that stops the check running again on unchanged code is not keyed by the prompt, so an iteration that was already stopped by this finding needs a changed commit before the check runs again.
- Revisit when: Other mandatory dependencies appear (for example the scanner plugins) and the list in the prompt should come from the conformance rules themselves.

## AUTO-ADR-074: A repository added to a workspace can join an existing release lineage

- Status: Accepted (auto-default)
- Date: 2026-12-19 · Milestone: after M6
- Question: A workspace that gains a backend repository after releases of the frontend were published was told the last release "was published from another computer" and could not release at all.
- Context: The previous manifest lists the repositories of that release. The old rule required it to describe every repository the workspace has now.
- Decision: The manifest still has to describe the orchestration project, and every repository it does list has to be the same GitLab project as the workspace's. A repository it does not list starts from its master branch, like the first release of a new workspace, so every commit in it must be one of the iterations being released or be accepted by name. A repository the workspace no longer has is still tolerated.
- Alternatives considered: Refusing until a person edits the manifest by hand: nothing in the product writes manifests by hand. Guessing the baseline from the newest tag: the backend has none.
- Impact: Releasing after adding a repository works and shows its whole history for acceptance, which is long for a repository that existed for a while.
- Revisit when: A person wants to say "this repository started at this commit" instead of accepting each commit.

## AUTO-ADR-075: A frontend that agents extend needs an owner-made scaffold; the convergence check ignores the engine's own Spec Kit documents

- Status: Accepted (auto-default)
- Date: 2026-12-21 · Milestone: after M6
- Question: The first two attempts at a frontend iteration (I-0010, I-0011 before the fixes) ended in manual fix. Why, and what changes?
- Context: Agents have no shell, so they cannot run `npm install` and cannot make a lockfile. The engine's conformance rules require a lint script, a dependency architecture rule, a typed gateway client in `src/api/` and design tokens. A frontend repository with none of that cannot pass, whatever the agent writes. Separately, the plan told implementers to write `research.md` and `quickstart.md` into a repository, but the engine keeps those documents with the iteration, so convergence reported them missing three times.
- Decision: The owner (a person, in practice) gives a brownfield frontend its scaffold through a merge request: pinned dependencies and lockfile, strict TypeScript, ESLint with a `no-restricted-imports` rule, the gateway client, design tokens, Playwright with a desktop and a phone project, and axe. Iterations then add features to it. The convergence prompt now says the Spec Kit documents are kept by the engine and their absence is never missing work, and the planning guideline says never to assign a task that writes one into a repository.
- Alternatives considered:
  - Let the agent scaffold the project: it cannot produce a lockfile, and a pinned lockfile is a mandatory control.
  - Give agents a shell: the plan forbids it.
  - Relax the conformance rules for the first iteration: they are mandatory controls.
- Impact: A greenfield frontend still starts with a person's scaffold. No automatic scaffolding step exists. The scaffold had to use TypeScript 6.0 because the lint plugin does not support 7 yet (decision C10 of M0 still holds).
- Revisit when: A scaffolding step run by the engine, with a reviewed template, is wanted.

## AUTO-ADR-076: Owner's answers of 21 December 2026: GitLab 16.8, screens approved for now, Oracle 19c

- Status: Accepted (the owner stated these; nothing was guessed)
- Date: 2026-12-21 · Milestone: after M6
- Question: The self-hosted GitLab version, the visual approval of the derived screens and the Oracle version were open.
- Context: AUTO-ADR-005 assumed GitLab 16.11 as the floor. Everything real so far ran on gitlab.com (a much newer GitLab) and Oracle Database Free 23ai.
- Decision: The target is GitLab 16.8. The derived screens in the review project are approved for now (AC-25). The target database is Oracle 19c, and the generated code uses only typical features that are the same across Oracle versions.
- Alternatives considered: None: these are facts about the owner's environment.
- Impact: (1) The REST calls the engine makes (protected branches and tags, merge requests, pipelines by commit, jobs, tags, releases, generic packages, repository commits with actions, compare) are older than 16.8 as far as the documentation says, but no call has been made against a 16.8 server, so that is expected, not shown. 16.8 no longer receives security fixes. (2) The screens approval is "for now": a later change to a screen is not covered. (3) Oracle 19c has no 23ai-only features (for example the JSON relational duality, the native boolean column, `IF NOT EXISTS` in DDL). The tests so far ran on 23ai Free, so a migration that uses one of them would pass here and fail on 19c. The guideline for migrations should say so.
- Revisit when: The first run against the real 16.8 server, or the first migration run on a 19c database.

## AUTO-ADR-077: Agents get the effect of a shell in three bounded ways, and still have no shell

- Status: Accepted (auto-default). The owner asked for all three on 21 December 2026 and left the order to me.
- Date: 2026-12-21 · Milestone: after M6
- Question: Agents cannot run commands, which made a new frontend impossible (no lockfile) and cost whole passes on errors a type check or a linter finds in seconds. What do we give them without giving them a shell?
- Context: A shell would let an agent change the environment, read credentials and reach the network. The plan forbids it, and untrusted repository text can steer an agent. What the agents lacked was a program's output, not the program.
- Decision: (1) A work package may be a scaffold: the engine copies a reviewed template (`templates/frontend-react`), adds the dependencies the approved plan names with exact versions, and has npm write only the lockfile (`--package-lock-only --ignore-scripts`, with the same credential-free environment as checks). It refuses a repository that already has a package.json and keeps a README the team wrote. What it writes must be exactly the template's files and the lockfile. (2) The repository's `quick_checks` run on a copy of what an agent wrote, before it is committed. A failure goes back to the same agent, at most `repair_attempts` (default 2) times, without using an implementation pass. Whatever still fails is committed anyway so verification reports it with everything else. (3) An agent asks for a library by writing `.agentic-requests.json`. The engine validates it (exact version, a real package name, at most five, a reason), adds it to package.json only if the package may write that file, runs the installer, deletes the request file and records each dependency in the commit. The implementation document lists them under "Dependencies added by agents". An agent that edits package-lock.json itself is rejected, because a hand-written lockfile can point at any tarball.
- Alternatives considered: A shell restricted to an allow-list in a container (more autonomy, but prompt injection plus network makes isolation carry the whole case, and it reverses a plan rule, so it needs the owner's decision). Letting agents edit lockfiles (not verifiable). A template chosen by the agent without review (the templates are the reviewed part).
- Impact: A new frontend no longer needs a hand-made scaffold. Cheap errors are fixed inside a package instead of costing a pass, at the price of agent runs that the iteration budget counts. A requested dependency is a supply-chain decision: the exact version and the reason are shown, and the installer runs no scripts, but nobody checks the package itself. Read the list at review. `quick_checks` run what the owner configured on this computer or in the configured container, as `checks` do. Backend dependencies need no request: Maven reads the pom.
- Revisit when: A real iteration shows repair attempts that do not converge, or the owner approves a contained shell.

## AUTO-ADR-078: A release waits for every repository an iteration changed, and for the commit that was reviewed

- Status: Accepted (auto-default). It is the next task in the M7 handoff.
- Date: 2026-12-21 · Milestone: after M6
- Question: A release treated an iteration as merged as soon as any repository had a merge request from its branch. Is that enough?
- Context: An iteration that changed the backend and the frontend produces two merge requests. With one merged, a release could go on to tag a state where half the iteration is missing. A branch name can also be reused by a different merge request, which would count as the iteration's.
- Decision: The commits that verification recorded for each repository are read from the verification report (checked against its recorded hash) and stored with the iteration in the release preview, so the approver authorizes them. A release stays in WAITING_MERGES, saying which repository is missing, until each of those repositories has a merged merge request that contains the reviewed commit. A merge request from the iteration's branch that does not contain it is a problem at preview and blocks the release afterwards. An iteration with no recorded commits keeps the old rule.
- Alternatives considered: Recording merge request numbers at the merge phase (the merge phase has them, but a person can also open and merge the request in GitLab by hand, and the commit is what was reviewed). Comparing branch heads (a rebase or squash changes them).
- Impact: Releases of two-repository iterations are safer. A report that cannot be read, or whose hash differs from the journal, makes the preview fail with the file named. The engine wiring that reads the report has no test of its own yet, only the parser and the service (a gap).
- Revisit when: A real two-repository iteration is released, or squash merges are used with a GitLab that does not list the original commits of a merge request.

## AUTO-ADR-079: A real run from an empty repository found six faults in the scaffold work; the plan is now tried before anyone approves it

- Status: Accepted (auto-default). It follows AUTO-ADR-077; the owner asked for the real run.
- Date: 2026-12-22 · Milestone: after M6
- Question: Does the scaffold, repair and dependency-request work hold up on a real iteration that starts from an empty repository, with real agents?
- Context: A new sandbox group (`agentic-sandbox-fresh`) with an empty frontend project, a CI file added by merge request, and iteration I-0013 (a small link-list page, no backend). The run needed eleven restarts of the engine's own code, roughly $13 of real agent calls across them, and did not finish: it ended in MANUAL_FIX_REQUIRED at pass 11 after a verification failure in the browser checks.
- What the run found, and what changed:
  1. Clarify rejected for editing the requirements checklist beyond ticking boxes. The apply prompt now says what the engine allows.
  2. The planner chose libraries that cannot be installed beside the template's pinned versions (an ESLint plugin whose peer range stops at ESLint 8). The planning prompt now lists what the template pins, and the engine tries each scaffold's install while it plans. A plan that fails is sent back to the planner once with what npm said; a second failure fails the phase, so the person never approves a plan that cannot be built.
  3. A scaffold package was started again in every later pass and refused ("repository already has package.json"). A started project is not made again.
  4. After fix 3, a started scaffold package was skipped altogether, so nobody could fix the files it owns (tsconfig.json, eslint config). It now runs its agent on the findings, inside its own paths.
  5. A dependency request was rejected when the package's paths did not include package.json. The engine writes package.json and the lockfile for a request itself, so the paths no longer have to include it. The agent's own edit of package.json is still refused when its paths do not include it, and a package that may edit package.json can change scripts.
  6. Convergence kept adding work that was not asked for (Firefox, WebKit and Edge projects, a test for the lint config, deleting unused scaffold files) and reported the same open items for many passes. This was not changed: it is a finding about the convergence check, not a defect with an obvious fix.
- Decision: Fixes 1 to 5 are made with a test that failed first. Fix 6 is recorded and left to the owner.
- Alternatives considered: Letting the planner's dependency choices fail at implementation (found only after approval and a paid agent run); installing at plan time inside the planner's own call (the planner has no shell).
- Impact: Plan-time install means planning may run npm once or twice per scaffold. The real run never produced an agent dependency request, so that path is verified only by tests and by the earlier manual npm run. The repair loop's real effect was not isolated either. The run did show the engine starting a project from the template with a real lockfile, a pipeline passing on the new project's CI, and the merge request path of the earlier runs.
- Revisit when: Another real run from an empty repository; or the owner decides what convergence may add.

## AUTO-ADR-080: Convergence has to quote the approved words that require the missing work

- Status: Accepted (auto-default). The owner asked for the open findings to be fixed; this closes fault 6 of AUTO-ADR-079.
- Date: 2026-12-22 · Milestone: after M6
- Question: The convergence check kept adding work nobody asked for, so passes did not end. What may it add?
- Context: It returned free text, and whatever it returned failed verification. It also read its own earlier additions in tasks.md as if a person had approved them.
- Decision: Each missing item names the exact words of the specification, the plan or the approved part of the tasks that require it. The engine looks the quote up. An item whose quote is not there gets one more agent call to find the right words. What is still unsupported is listed in the verification report under "Suggestions outside the approved scope", does not fail verification and is not sent to the next pass. Quotes are matched as whole words inside one document. A task counts only if it is also in the planning document that was approved at G4, so text an earlier convergence run appended does not count. The second call can support an item of the first and never add one. Without the approved planning document verification stops and asks a person. If the agent appends work but returns no items, the appended text still fails verification, as before.
- Alternatives considered: Letting the agent label items as required or optional (it is the same judgement that went wrong). Limiting how often convergence may fail (would pass code with a real gap). Dropping unsupported items silently (a badly quoted real gap would vanish).
- Impact: Extras no longer cost passes. A real gap that is quoted wrongly twice no longer fails verification by itself, so the person at G5 has to read the suggestions. The check shows that the quoted words exist, not that they really require the item. At most one extra agent call per verification.
- Revisit when: A real run shows a true gap among the suggestions, or unrequested work that carries a valid quote.

## AUTO-ADR-081: A release holds the workspace's writer lease

- Status: Accepted (auto-default)
- Date: 2026-12-22 · Milestone: after M6
- Question: Two computers with separate journals could run a release of the same workspace at the same time. What stops them?
- Context: The state table required `release_lease_held` before tagging, and the release service reported it as true without checking anything. The lease of AUTO-ADR-049 covered only implementation and merge.
- Decision: The same lease is taken when a release is authorized, at the start of every step that talks to GitLab, and again before each tag or tag protection is created. A release that cannot get it waits and says who holds it. It works without live mode too. A workspace with no repository in its live configuration cannot release, because there is nowhere to keep the lease.
- Alternatives considered: A second lease for releases only (implementation on one computer could then change main under a release on another). A lock in GitLab's package registry (no atomic create).
- Impact: Closes the release half of risk R8. The computer that releases keeps the lease afterwards, so a second computer needs a handoff, or a person who deletes the lease branch once the first is certainly not running.
- Revisit when: Releasing regularly from a computer other than the one that builds is wanted.

## AUTO-ADR-082: An existing tag protection is never removed or replaced

- Status: Accepted (auto-default), replaces the part of AUTO-ADR-061 about existing protections
- Date: 2026-12-22 · Milestone: after M6
- Question: What happens when `v*` is already protected in another way?
- Context: The engine deleted the protection and created its own. GitLab cannot change one in place, so the tags were open in between, and stayed open if the second call failed. A stricter rule, such as "no one", was loosened to Maintainers.
- Decision: No protection: create one for Maintainers. One that is at least that strict: leave it. One that is wider: stop before any change in any repository and ask a person to narrow it. A grant to a single user, group, key or custom role counts as wider, whatever level GitLab reports next to it, and so does a rule without any grant. Repositories that already have their tag are looked at too, and get the protection back if it was taken away.
- Alternatives considered: Keep replacing and restore on failure (the restore can fail too). Add a second, narrower rule next to it (GitLab applies the most permissive one).
- Impact: A release into a project with a wide rule needs one manual change. A rule that allows no one makes GitLab refuse the tag, and the release says so. Only the `v*` rule is looked at, not other patterns that also match.
- Revisit when: GitLab offers a way to change a protection in one call on the versions we target.

## AUTO-ADR-083: Nothing else moves in a workspace while work is handed over

- Status: Accepted (auto-default)
- Date: 2026-12-22 · Milestone: after M6
- Question: An export takes seconds and gives up the lease before the iteration is marked as handed over. What if someone presses Resume in between?
- Context: The iteration could then run here while its file was already usable on another computer. Two imports of one file could also overlap.
- Decision: While an export or import runs, commands, new phases, manual-fix actions, new iterations, release steps and release commands, and other handoffs in that workspace are refused or wait. The other way round, a handoff is refused while an agent, a release step, a manual fix or an Oracle check is working in the workspace. An export is also refused while a release of the workspace is unfinished, because the release needs the lease.
- Alternatives considered: Marking the iteration as handed over first (a failed export would leave it stuck). A database lock for the whole export (it would stop every other workspace during network calls).
- Impact: A person may be asked to try again in a moment. The guard is in memory: if the service dies during an export, the iteration stays here and the export can be repeated.
- Revisit when: Exports take long enough to be in people's way.

## AUTO-ADR-084: A workspace's Oracle database can be described and changed in the UI

- Status: Accepted (auto-default)
- Date: 2026-12-22 · Milestone: after M6
- Question: The Oracle check needs a profile, but only a raw API call at workspace creation could set one, and an imported workspace has none. How does a person add it?
- Context: Neither the page nor the terminal client offered it, so a backend could not get past the readiness check. Found while checking the guide against the code, and by the external review.
- Decision: Owners and operators can add or replace the profile on the workspace page (`PUT /workspaces/:id/database/profile`). It holds a reference to the credential, never the credential. Any change discards the last check result, also under the same name, and a check that was running during the change does not count, even if the old details were put back. The check command stays in the workspace file.
- Alternatives considered: Editing the profile in the workspace file (two places to keep in step). Entering the command in the page (it would let anyone with the page run a program; see AUTO-ADR-068).
- Impact: The profile only describes the database. The command decides what is tested, and the engine cannot see whether the two agree.
- Revisit when: The engine itself connects to Oracle.

## AUTO-ADR-085: GitLab and the Oracle server are described once for the whole service

- Status: Accepted (owner's request), changes where the values of AUTO-ADR-084 are entered
- Date: 2026-12-22 · Milestone: after M7
- Question: The GitLab address, parent group and Oracle server were entered again for every workspace. Where do they belong?
- Context: The owner asked for one shared set in Settings, with only the schema and credentials differing per workspace.
- Decision: The owner sets both in Settings. A workspace adds its product group, project names, schema and credential pointer. A changed Oracle server is applied to every workspace that uses it and discards their last check. A changed GitLab address applies to projects created from then on. Values already in use are suggested when nothing is stored yet.
- Alternatives considered: Shared values that a workspace can override (two places to look for one answer). Moving existing projects along (a move breaks clones and links).
- Impact: The older route that stores a full profile for one workspace still works for scripts. A handoff file does not carry the shared settings.
- Revisit when: One service has to work with two GitLab servers or two Oracle servers.

## AUTO-ADR-086: Descriptions in GitLab are for people, not for recognising projects

- Status: Accepted (auto-default)
- Date: 2026-12-22 · Milestone: after M7
- Question: GitLab showed a long workspace ID next to every group and project. How does the engine recognise its own projects without it?
- Context: The ID was the description, written so that a project whose creation reply was lost could still be recognised.
- Decision: The description says what the project is for and names the product. The journal records the project IDs that were created. Just before a creation it also records the intended path, so a lost reply is recognised by that path together with the exact description. Old descriptions are still recognised, and the setup check offers to replace them.
- Alternatives considered: Keeping the ID in a project topic or variable (visible to people as well, and needs more rights). Recognising by path alone (someone else's project could be taken over).
- Impact: If the journal is lost, projects are no longer recognised as ours. They can still be connected, with their settings left alone.
- Revisit when: Two installations have to share the setup of one product.

## AUTO-ADR-087: The pages follow the work, and a review opens by itself

- Status: Accepted (owner's request). Where Documents and Code are is replaced by AUTO-ADR-090
- Date: 2026-12-22 · Milestone: after M7
- Question: How should the pages be arranged so that they match the supplied sample and the natural order of the work?
- Context: The owner found the page unlike the sample, disorganised and narrow, with no document preview and no review that opens on its own.
- Decision: Live Flow, Details, Documents and Code belong to the open iteration. Workspaces, Releases and Settings cover everything. The page opens on the iteration that waits for a person. A review or question opens once by itself, only for a role that may decide it. After that the button on the page opens it. Pages use the full width.
- Alternatives considered: Opening the review again on every visit (it gets in the way of looking around). Opening it over any page (it would interrupt settings or a release).
- Impact: "Home" and "Agents & recovery" are gone. Their contents are in Workspaces, Settings and Details. The flow graph shows only what the journal records, unlike the sample's invented timings.
- Revisit when: People work on many iterations at once and need an inbox.

## AUTO-ADR-088: An iteration can be exported as a zip of documents and code

- Status: Accepted (owner's request). "Cannot be imported" is replaced by AUTO-ADR-089
- Date: 2026-12-22 · Milestone: after M7
- Question: What is in an exported package, and how does it differ from a handoff?
- Context: Documents and code could only be read on the page or in GitLab. A handoff file moves the work and stops it here.
- Decision: A zip with the current documents, the code committed on the iteration's branch, a short readme and a fingerprint of every file. Anyone who can see the iteration can export it, at any stage, and nothing changes. Links, submodules and unsafe names are left out, and 200 MB is the limit.
- Alternatives considered: Including the git history (large, and GitLab has it). Reusing the handoff file (it carries approvals and state).
- Impact: The package cannot be imported. It contains everything on the branch, so it deserves the same care as the repository.
- Revisit when: Someone needs a signed package, or one for a whole release.

## AUTO-ADR-089: The exported package can be imported, and it is the only file to know about

- Status: Accepted (owner's request)
- Date: 2026-12-22 · Milestone: after M7
- Question: Export gave a zip and import took a JSON file. How do they become one thing, and what does an import do?
- Context: The owner expects to import what was exported, without creating anything first, and to export while canceling so that the work can be picked up again.
- Decision: The zip also carries the state (the same record as a handoff, with its integrity hash) and the commits of the iteration branch as git bundles. A handoff now downloads this zip too. Importing brings the workspace, documents, commits, approvals, attempts and costs. What waited for a person still waits; what was running is paused. It takes the place only of the same iteration when that one was canceled or handed off, never of an open or completed one. Owner only. A live import takes the writer lease, so it is refused while another computer holds it. Canceling asks first, with "export the package first" ticked, and cancels nothing if the export fails.
- Alternatives considered: Overwriting an open iteration (loses work silently). Giving a clashing iteration a new number (the number is in branch names and documents). Resuming at once after an import (it would spend money unasked). Releasing the lease when an iteration is canceled (others in the workspace may need it).
- Impact: Everyone who may export now gets the state too, which they can already see on the page. The hash finds damage, not forgery. A live iteration that was canceled can be picked up on the same computer; to move it, hand it off instead of canceling.
- Revisit when: Packages come from people the owner does not know, or numbers clash often between computers.

## AUTO-ADR-090: A calmer page: fewer tabs, a folded queue, quiet focus, errors on top

- Status: Accepted (owner's request)
- Date: 2026-12-22 · Milestone: after M7
- Question: How to read the owner's remarks about the top menu, side bar, focus borders, events and errors?
- Context: Documents and Code stood beside Live Flow although they are details of the iteration. Every control showed a thick blue ring when focused, and tooltips stayed open after a click.
- Decision: The top menu keeps Live Flow and Details; Documents and Code are pages inside Details. The queue is folded each time a person arrives on the live flow and stays open there once they open it, until they leave. Keyboard focus is a thin slate outline, fields darken their border. Tooltips and hover styles follow the mouse only. Events are in a closed "Log". "Error messages are displayed on top" was read as: errors of an action appear above everything, dialogs included, wherever the page is scrolled.
- Alternatives considered: No focus mark at all (keyboard users would be lost). Remembering the open queue on the live flow for ever (the owner asked for it to fold on arrival).
- Impact: The lists of documents and code are one click further away. Tooltips in the flow are not shown for keyboard focus; the same text is in the panel below the graph.
- Revisit when: Errors are wanted beside the control that caused them instead.

## AUTO-ADR-091: The browser's own word decides whether a request is ours

- Status: Accepted (auto-default)
- Date: 2026-12-23 · Milestone: after M7
- Question: The page was blank on 127.0.0.1 but worked on localhost. How can the origin check stay strict and still work?
- Context: A browser extension rewrote the `Origin` header to `http://127.0.0.1`, without the port, on every request to that address. The service then refused its own script and stylesheet with 403 `bad_origin`.
- Decision: When a request has an `Origin` and the browser also sends `Sec-Fetch-Site`, that header decides: only `same-origin` is accepted. Without it, `Origin` must match exactly, as before. The checks on Host, session and CSRF token are unchanged.
- Alternatives considered: Accepting `http://127.0.0.1` without a port (any other local page affected by the same extension would pass). Dropping the origin check (loses a layer). Asking people to turn the extension off (it would come back with the next one).
- Impact: Mission Control works beside such extensions. A page on another port of this computer is refused even if its `Origin` was rewritten to look like ours.
- Revisit when: Mission Control is opened to other computers; browsers do not send `Sec-Fetch-Site` over plain HTTP there.

## AUTO-ADR-092: Artifacts, Visual Flow and Fix are the words on the page

- Status: Accepted (owner's request)
- Date: 2026-12-23 · Milestone: after M7
- Question: Which names do people see, and how far do the new names go into the code?
- Context: The owner renamed documents to artifacts, Live Flow to Visual Flow and Defect fix to Fix, and wants no trace of the names and milestones used while building the tool.
- Decision: The page, messages, exported package (`artifacts/`), commands and guides use the new words, and the product is called Agentic SDLC. Stored names stay: flow `defect_fix`, the setting `require_documents_viewed` and the data folder `runtime/mission-control`. Overview shows the artifacts of the current stage, the Artifacts page those of all stages. The badges Connected and Simulated are gone; a lost connection shows as an error, and a simulated artifact says so in its text.
- Alternatives considered: Renaming stored values too (existing iterations, packages and scripts would need a migration for no visible gain).
- Impact: One guideline file lost the old name, so an open iteration that was approved under it can ask for approval again. Older entries in this log keep the words of their time.
- Revisit when: The stored format changes for another reason.

## AUTO-ADR-093: An artifact shows a summary first, taken from its own text

- Status: Accepted (auto-default)
- Date: 2026-12-23 · Milestone: after M7
- Question: Where does the summary of an artifact come from?
- Context: The owner wants a summary on the page and the whole artifact in a dialog with formatted and raw text, copy and download.
- Decision: The summary is the first paragraph and the section titles of the artifact. No agent is called. The dialog also compares with the version before. A gate review still shows the full text at once, because that text is being approved.
- Alternatives considered: A summary written by a model (costs money, and could say something the artifact does not). The dialog inside the gate review too (one more click before every approval).
- Impact: An artifact with a poor first paragraph has a poor summary.
- Revisit when: Agents write a summary section of their own.

## AUTO-ADR-094: The queue is grouped by what an iteration needs

- Status: Accepted (auto-default)
- Date: 2026-12-23 · Milestone: after M7
- Question: Which groups, and which are closed at first?
- Context: The owner asked for groups with completed and canceled collapsed, important facts on hover, and the seldom used actions in a menu.
- Decision: Needs you, In progress, Not started, Paused, Handed off, Completed, Canceled. The last three are closed. The card on hover shows the status, workspace, type, stage, scope, decided gates, last change and the start of the request. Pause, Export package and Cancel iteration are in More actions. Start and Resume stay as buttons.
- Alternatives considered: Grouping by workspace (does not show what is urgent). Putting Start and Resume in the menu too (they are the next step).
- Impact: The card needs a mouse. The same facts are on the iteration's own page.
- Revisit when: The queue holds so many iterations that a search is needed.

## AUTO-ADR-095: Simulated runs write a small working example with a pipeline

- Status: Accepted (owner's request)
- Date: 2026-12-23 · Milestone: after M7
- Question: How complete should a simulated run be?
- Context: A simulated run ended without code, so half of the page stayed empty.
- Decision: It writes artifacts from the words of the request, and a small API, page or both with tests and a `.gitlab-ci.yml`. The example uses only what Node includes and keeps its data in memory. The tests of the engine run the tests of the example.
- Alternatives considered: A Java and Oracle example (its pipeline needs downloads and a database). Pushing the example to GitLab (a practice run should not touch anything outside this computer).
- Impact: The example does not follow the chosen architecture. Every artifact says it comes from a practice run.
- Revisit when: People take the example for a real result.

## AUTO-ADR-096: The first pipeline comes from a template that the engine fills in

- Status: Accepted (owner's request)
- Date: 2026-12-23 · Milestone: after M7
- Question: Who writes `.gitlab-ci.yml` in a real run?
- Context: Agents may not touch pipelines, because those run with the project's credentials. But a merge waits for a passing pipeline, so a new repository could not finish.
- Decision: If a repository has none, the engine adds one from `templates/gitlab-ci/` for Node, Maven or Gradle, as its own commit after the first pass. Only version numbers and the names of known scripts are taken from the repository. A person reads it at G5. An existing pipeline is never changed, and if the build tool is not recognised nothing is added.
- Alternatives considered: Letting an agent write it (text from a repository could end up running with credentials). Always replacing it (teams own their pipelines).
- Impact: Repositories with other build tools still need a person. The Maven template downloads its dependencies.
- Revisit when: Teams want different stages for each product.

## AUTO-ADR-097: Existing source is a folder that is only read

- Status: Accepted (owner's request)
- Date: 2026-12-23 · Milestone: after M7
- Question: How does a brownfield iteration find the existing system?
- Context: The remote had to be written into a file by hand. The owner's case is a project that is already cloned from GitLab, and pointing at it should be enough.
- Decision: A person enters the folder of the clone, for each part, on the Workspaces page or while creating the iteration. The engine reads its origin, default branch, commit, languages and build files, drops any credential from the address, and works on its own copy of the same GitLab project. It warns about changes that are not pushed. The workspace file still wins where it names a remote. Setting up GitLab then binds the existing project where it is.
- Alternatives considered: Working in the folder itself (could disturb unfinished work, and an agent would see its git data). Uploading a zip (no history and no project to merge into).
- Impact: The path is stored on this computer only and does not travel with a package.
- Revisit when: The service runs somewhere other than the person's computer.

## AUTO-ADR-098: For an existing system the choice is: existing service or new microservice

- Status: Accepted (owner's request)
- Date: 2026-12-23 · Milestone: after M7
- Question: How is the place of a change decided?
- Context: The owner wants the architect to advise, and to be able to keep the change in the existing service whatever the advice is.
- Decision: The architect chooses between those two and gives a reason. A person decides. Keeping the change in the existing service needs no reason, unlike other differences from the advice. A new microservice goes into `services/<name>` of the backend repository.
- Alternatives considered: A new GitLab project for each microservice (the change would be spread over several merge requests, and a workspace has one backend project today).
- Impact: A microservice in the same repository shares its pipeline and release tag until someone splits it off.
- Revisit when: Workspaces can hold more than one backend project.

## AUTO-ADR-099: The scope of an iteration comes from its requirements

- Status: Accepted (owner's request)
- Date: 2026-12-23 · Milestone: after M7
- Question: When is a backend or a frontend left out?
- Context: A request for an API still led to questions about a frontend architecture, and to a frontend project.
- Decision: The requirements agent returns the scope with a reason, which is part of what is approved at G1. A person can set it when creating the iteration, and then that holds. In doubt both are built. The part that is not built has no architecture question, no tasks and no code. In simulated runs word rules decide. Setting up GitLab asks which parts the product has, makes no project for the others, and can add one later.
- Alternatives considered: Asking every time (one more question that the requirements usually answer). Deciding the GitLab projects from one iteration (projects belong to the product).
- Impact: Word rules can misread an unusual request in a simulated run. The result is shown, and can be chosen by hand.
- Revisit when: An iteration needs more than one backend or frontend.

## AUTO-ADR-100: The Oracle test is built in, and signs in with a stored password

- Status: Accepted (owner's request)
- Date: 2026-12-23 · Milestone: after M7
- Question: How can the Oracle test work without a hand-written command?
- Context: The test only ran a command from the workspace file, so without one it always failed. The settings had no URL either.
- Decision: Settings hold the URL. The API signs in as the workspace's schema with the `oracledb` driver in its thin mode and runs one query. The password is read from the credential store of this computer, where `scripts/oracle-password.mjs` puts it. A URL with a user name or password is refused. A workspace that names `oracle_check` keeps using that command, for example for a vault. This replaces the part of AUTO-ADR-068 that required a command.
- Alternatives considered: A password field on the page (secrets would pass through the browser). JDBC (needs Java). Oracle Instant Client (a large download).
- Impact: One more dependency, loaded only when a test runs. Its install script is not run. Signing in proves access, not that migrations work.
- Revisit when: A vault should be supported directly, or the service runs for several people.

## AUTO-ADR-101: Parent groups are chosen from GitLab

- Status: Accepted (owner's request)
- Date: 2026-12-23 · Milestone: after M7
- Question: Where does the list of parent groups come from?
- Context: People had to know and type the exact path.
- Decision: The groups in which the stored token is at least Developer, read from GitLab when the form opens. A group can still be typed, and is asked for when no token is stored or GitLab does not answer. Each workspace can have its own parent group.
- Alternatives considered: Keeping a copy of the list (goes stale).
- Impact: The list shows what the token may see, which can be more than one product.
- Revisit when: An instance has so many groups that the list needs a search.

## AUTO-ADR-102: Agents may read both repositories, and only change the ones in scope

- Status: Accepted (agreed with the Codex review)
- Date: 2026-12-23 · Milestone: after M7
- Question: What does a scope of one part mean for the other repository?
- Context: The review found that a frontend-only iteration still gave agents the backend code, and that the package and a handoff carried a copy of it. The design document said only the repository in scope was copied.
- Decision: Agents read both. A page has to fit the API it calls, and an API must not break the pages that use it. Only the part in scope is changed, exported or pushed in a handoff. If the other repository unexpectedly has commits of this iteration, it goes along, so nothing is lost silently. When a person chose one part and its existing source is missing, discovery stops. With both parts, one of them can be new.
- Alternatives considered: Hiding the other repository from the agents (they would guess at the interface between the two).
- Impact: The text of the other repository is sent to the model, as before.
- Revisit when: The repositories of a workspace belong to teams that may not read each other's code.

## AUTO-ADR-103: A question fits on one screen

- Status: Accepted (agreed with the Codex review)
- Date: 2026-12-23 · Milestone: after M7
- Question: How long may the questions of an agent be?
- Context: The owner wants no dialog that has to be scrolled, but agents could return any number of options of any length.
- Decision: At most 6 options of 160 characters, a question of 300 and a context of 600. The limits are in the prompt and the schema. Many or long options are shown in two columns. If the agent leaves its recommended answer out of the options, it is added instead of failing a paid run. A browser test shows the longest question at 1280 by 900.
- Alternatives considered: Pages inside the dialog (options could not be compared). Cutting long options (changes what a person agrees to).
- Impact: An agent that ignores the limits fails the step, which is then tried again.
- Revisit when: Runs fail because of these limits.

## AUTO-ADR-104: Approval waits for the reading status, not for its failure

- Status: Accepted (agreed with the Codex review)
- Date: 2026-12-23 · Milestone: after M7
- Question: What does the Approve button do while the page does not know what was read?
- Context: The button was usable before the page knew, and a failure to record the reading was not shown.
- Decision: Approve waits until the status is known. If it cannot be loaded, the page says so and offers to check again, and Approve can be used: the service refuses if something was not read. A tick appears only when the service has counted the reading.
- Alternatives considered: Blocking on failure (a fault in a side question would stop the work).
- Impact: The button becomes usable a moment after the dialog opens.
- Revisit when: Reading becomes mandatory everywhere.

## AUTO-ADR-105: A repository belongs to one workspace

- Status: Accepted (no question asked)
- Date: 2026-12-23 · Milestone: after M7
- Question: Can two workspaces use the same existing source?
- Context: The owner asked for existing source to be tied to one workspace. Two workspaces on one repository plan against each other and nobody owns the service.
- Decision: Choosing source is refused when another workspace has that repository as source, in its hand-written file or as its GitLab project. Addresses are compared without regard to spelling (SSH, HTTPS, `.git`). Duplicates that existed before are left alone.
- Alternatives considered: A warning only (the conflict would show up at the merge).
- Impact: Work on an existing service has one place.
- Revisit when: One repository has to hold services of several products.

## AUTO-ADR-106: One service catalogue over all workspaces, filled at the merge

- Status: Accepted (no question asked)
- Date: 2026-12-23 · Milestone: after M7
- Question: Where is the catalogue kept, and when does it change?
- Context: The owner asked for a catalogue of services and API contracts that is updated whenever a service is added.
- Decision: One catalogue in the journal. The architect writes the entry and an OpenAPI 3 contract in the design approved at G3. After the merge the contract file in the code is taken, or else the design. Existing backends are added when they are chosen. Contracts are kept as versions.
- Alternatives considered: A catalogue per workspace (would miss the service another team has). A file in GitLab (needs a live connection to plan). Adding at the design (would list services that were never built).
- Impact: Every design with a backend has a contract. The catalogue is not in exported packages, so another computer has its own.
- Revisit when: Several people need one shared catalogue.

## AUTO-ADR-107: The architect advises where the work belongs before anything is planned

- Status: Accepted (no question asked)
- Date: 2026-12-23 · Milestone: after M7
- Question: When is a request compared with the catalogue, and who decides?
- Context: The owner asked for a check at the start of each iteration, with a reasoned override.
- Decision: A first stage, `service_fit`, runs when there are services and a backend may be built. The architect advises to extend, build new or change nothing. An owner or approver decides, and must give a reason to differ. The architecture stage then skips that question.
- Alternatives considered: A check in the new iteration dialog (an agent run would block the dialog, and simulated and live would differ). A gate (nothing has been written that needs approval).
- Impact: One more decision and one more agent run per iteration once a service exists.
- Revisit when: The advice is followed almost always.

## AUTO-ADR-108: An iteration moves to the workspace of the service it extends

- Status: Accepted (no question asked)
- Date: 2026-12-23 · Milestone: after M7
- Question: What happens when the best service is in another workspace?
- Context: A workspace holds the repositories, and a repository belongs to one workspace.
- Decision: Confirming such a service moves the iteration there. The page says so before the confirmation, and the event log records where it came from.
- Alternatives considered: Refusing it (the person would have to type everything again). Writing to two workspaces (breaks AUTO-ADR-105).
- Impact: The spending and settings of the other workspace apply from then on.
- Revisit when: People get rights per workspace.

## AUTO-ADR-109: The architect may be unsure at first, and checks again after the requirements

- Status: Accepted (agreed with the owner)
- Date: 2026-12-23 · Milestone: after M7
- Question: What if a request does not say enough to tell which service it belongs in?
- Context: The first look had to choose, so a vague request got a guess. The creation dialog also asked new or existing before the architect had looked. The owner pointed out that the requirements often settle it.
- Decision: The first look may answer that it is unsure and ask up to three questions about the business. A second look, `service_check`, compares each approved requirement and always answers. A person decides once, and again only if the check disagrees. The creation dialog no longer asks new or existing. This extends AUTO-ADR-107.
- Alternatives considered: Only one look after the requirements (existing code would always be read late). Questions beside the specification questions (too late for the requirements). A check that always asks for confirmation (a second click without a reason).
- Impact: One more agent run per iteration with a backend, once a service exists. An iteration changes one service, and others are listed as separate work.
- Revisit when: The check almost never disagrees.

## AUTO-ADR-110: Extending code from before adds a baseline, also after the requirements

- Status: Accepted (agreed with the owner)
- Date: 2026-12-23 · Milestone: after M7
- Question: When is existing code read, if the service is chosen only after the requirements are approved?
- Context: Discovery ran only for iterations created as brownfield, before the requirements.
- Decision: Deciding to extend a service whose code was there before this tool adds discovery and G0 to the iteration. After G1 it also says whether the approved requirements still hold. If they do not, approving G0 has them written and approved again. Services this tool built, and fixes, go without a baseline.
- Alternatives considered: Always writing the requirements again (a second approval mostly for nothing). Leaving the decision to repeat to the person (easy to miss).
- Impact: A late choice can reopen G1. The approval of G1 otherwise stands, although the stage then also counts the guidelines for existing systems.
- Revisit when: Baselines are kept and used again between iterations.

## AUTO-ADR-111: A live build waits until everything it needs is there

- Status: Accepted (agreed with the owner)
- Date: 2026-12-27 · Milestone: after M7
- Question: When are the projects, the commands and the database asked for?
- Context: They were set by hand, and a missing one was found only after agents had been paid to write code.
- Decision: After G4 the engine looks at the projects, the token, the addresses, the branch, the checks, the container program and the database. If anything is missing the iteration waits at Prepare. Only a person starts the build, and everything is looked at again first. Every later implementation pass is looked at too.
- Alternatives considered: Asking for everything when the workspace is created (nobody knows then what is needed). Starting as soon as the last item is settled (spends money without a click).
- Impact: One new reason to wait, `build_setup`, and one new command, `start_build`. Simulated work is unchanged. Oracle is still asked for with every backend, because verification still demands it.
- Revisit when: The database is asked for only when data is needed.

## AUTO-ADR-112: How code is checked is set on the page, and belongs to one repository address

- Status: Accepted (no question asked)
- Date: 2026-12-27 · Milestone: after M7
- Question: Where are the check commands and the place they run kept?
- Context: They were in a JSON file that a person wrote by hand. A file without a container ran agent code on the computer without anyone having chosen that.
- Decision: The page stores the answer in `config/checks`, with who gave it. It wins over the file. A file with a container counts as an answer, and one without is only a suggestion. An answer does not apply to another address. Only an owner may choose this computer.
- Alternatives considered: Keeping only the file (easy to get wrong). Always a container (tests that start Oracle need a container program themselves).
- Impact: Products that ran their checks without a container are asked once. The file is still read for time limits, quick checks and the migration folder.
- Revisit when: Those settings are on the page too.

## AUTO-ADR-113: Only the installation in a container may use the network

- Status: Accepted (recommended in the plan, D6)
- Date: 2026-12-27 · Milestone: after M7
- Question: How can checks run without the network if libraries have to be downloaded?
- Context: The example in the guide opened the network for every check, because `npm ci` needs it.
- Decision: A container has `prepare` commands that run first with the network. The checks follow in the same folder without it. If an installation fails, no check runs. Install scripts are off in the suggestion, and agents may not write files that steer an installation.
- Alternatives considered: The network for everything (agent code could send files out). An image with all libraries (has to be rebuilt for every new library).
- Impact: Tried with a real container on Windows. Libraries the checks need outside the checked-out folder, as Maven does, are not kept between the steps.
- Revisit when: A build tool needs a shared cache.

## AUTO-ADR-114: Addresses come from the GitLab projects, and must agree

- Status: Accepted (no question asked)
- Date: 2026-12-27 · Milestone: after M7
- Question: Which address is right if several are known?
- Context: Projects were created by the tool, but their addresses still had to be copied into a file. Work could be done in one project and merged in another.
- Decision: The GitLab project gives the address if nothing else does. If the project, the existing source and the file name different projects, the build does not start and all of them are shown.
- Alternatives considered: Letting the page always win (changes silently where an existing product works). Letting the file win without a word (the old behaviour).
- Impact: Two spellings of one address count as the same.
- Revisit when: The file is no longer read.

## AUTO-ADR-115: Where the work belongs is decided once, with the requirements

- Status: Accepted (agreed with the owner)
- Date: 2026-12-27 · Milestone: after M7
- Question: When does a person decide which service the work belongs in?
- Context: It was asked at the start or after G1, and sometimes twice. It had a stage of its own.
- Decision: The architect still looks twice. The first look only asks questions, and starts the reading of code in the same workspace. The second runs before G1 opens, and its advice is part of that review. Approving G1, or skipping it, follows the advice. Another choice needs a reason. A second service in a workspace shares the backend project, in `services/<name>`, and the design is refused if it uses another folder. This changes AUTO-ADR-107, 109 and 110.
- Alternatives considered: A separate confirmation at G1 (a click without a reason). Reading the code of another workspace before the decision (costs money for work that may not go there).
- Impact: The stage Placement is gone. Iterations that were already waiting for the old question can still answer it.
- Revisit when: A service needs a GitLab project of its own within one product.

## AUTO-ADR-116: The requirements say whether data is kept, and Oracle follows from that

- Status: Accepted (agreed with the owner)
- Date: 2026-12-27 · Milestone: after M7
- Question: When does the work need Oracle?
- Context: Every backend needed a tested Oracle schema before it could be checked, also one that stores nothing.
- Decision: The requirements record `none`, `new` or `existing`, with the requirement that causes it. A person can change it at G1, and the requirements are then written again. Only existing data needs a linked schema. New data is tested in an Oracle that the tests start themselves. With no data, agents are told so, and a database script fails the check. A design that needs data after all blocks G3 and leads back to the requirements. If the baseline found Oracle, new data counts as existing.
- Alternatives considered: Changing the answer without writing the requirements again (the approved text would say something else). Asking for a schema for new data (nobody has one yet).
- Impact: Iterations from before this was asked are treated as before. That the tests really start their own Oracle is up to the project's checks and is not proven by the engine.
- Revisit when: The checks can report which database they used.

## AUTO-ADR-117: Existing tables are read before the design, and each change to one is approved by name

- Status: Accepted (agreed with the owner)
- Date: 2026-12-27 · Milestone: after M7
- Question: How does work begin on data that other people and systems may rely on?
- Context: Only the name of the schema was known. The design guessed the tables, and a change to one was hidden in a long document.
- Decision: After G1 the engine reads tables, columns and keys from the data dictionary, in a read-only transaction and never a row. A person says who else uses the schema and approves the list. The architect names every table that changes. For those that were there before, G3 needs an approval of each name. The final check refuses a script that changes another one. Before a build the tables are compared again.
- Alternatives considered: Reading at G0, as the agreed flow has it (whether data is needed, and whether it exists, is known only from the requirements). Trusting the text of the design alone (an agent can write a script that the design does not mention).
- Impact: A schema with a user of its own for reading is supported. A script is judged by its text, so SQL that is put together in program code is not seen. Nothing here ever says that a change is safe to run.
- Revisit when: It has run against a real Oracle, or a product uses more than one schema.

## AUTO-ADR-118: Work begins with describing it, and the button says what it costs

- Status: Accepted (agreed with the owner)
- Date: 2026-12-27 · Milestone: after M7
- Question: What does a person have to do before the first iteration?
- Context: The first screen asked for GitLab and Oracle, then for a workspace, and only then for the idea.
- Decision: The dialog for a new iteration accepts a new product name and makes the workspace with it. The first screen begins there. GitLab and Oracle are asked for before a build. The button says **Start paid analysis** or **Start practice run**, and a live iteration shows the amount at which it stops.
- Alternatives considered: A separate limit for the analysis (the limit of the iteration covers it, and two amounts are harder to understand).
- Impact: If the iteration cannot be created after its workspace was, the workspace stays and is used for the next try. Whether Claude Code is signed in is not checked before the start: a missing sign-in stops the first stage.
- Revisit when: A sign-in can be checked without a paid call.

## AUTO-ADR-119: Work stops when an old failure comes back

- Status: Accepted (from the agreed roadmap)
- Date: 2026-12-27 · Milestone: after M7
- Question: When is another pass not worth its money?
- Context: A run of about $13 repaired the same gap again and again and did not finish. Only the number of passes limited it.
- Decision: What failed is reduced to what stays the same between two runs. If everything an earlier pass failed on is back, the iteration stops, also when passes are left. Missing work is compared by the approved sentence that asks for it, because agents describe the gap differently each time.
- Alternatives considered: Comparing only with the pass before (misses A, B, A). Letting an agent judge the progress (costs money and can be wrong).
- Impact: Applied to the recorded failures of that run, the rule stops at the third failed check. A failure whose text changes every time is not recognised, so the number of passes stays as a second limit.
- Revisit when: The live exercises show stops that were wrong.

## AUTO-ADR-120: The page counts and names stages once, and says once that a person is needed

- Status: Accepted (from the agreed roadmap)
- Date: 2026-12-27 · Milestone: after M7
- Question: How does the page stay easy to read?
- Context: Visual Flow and Details counted different stages. The same news stood in the chip, the stage card and the message. Engine words such as gate, converge and telemetry were on the page.
- Decision: Both pages use one list, in which the build is one stage. The message with the button is the only place that says a person is needed. The page says review, final check, and time and cost. The API, the code and the terminal commands keep their names. A practice run carries a label.
- Alternatives considered: Renaming in the API too (breaks clients for nothing).
- Impact: Reasons in policy.yaml still say gate and appear on the page. That file changes only through its own review.
- Revisit when: policy.yaml is reviewed the next time.

## AUTO-ADR-121: Facts that would change the architecture are asked first, once

- Status: Accepted (from the agreed roadmap)
- Date: 2026-12-27 · Milestone: after M7
- Question: What does a person see when the architecture is chosen?
- Context: The page showed every option at once, and a warning about missing facts without saying whether they matter.
- Decision: The architect asks at most three questions, and only if an answer would change the recommendation. The answers go into one more assessment, which cannot ask again. The page then shows one recommendation with a reason and a drawback. The other options are behind **Choose differently**, and need a reason as before.
- Alternatives considered: Asking together with the questions about the specification (the architect has not looked by then). Asking until nothing is open (no end).
- Impact: A run with such questions pays for a second assessment. Without them nothing changes.
- Revisit when: People answer the questions without being able to know the answer.

## AUTO-ADR-122: Notices come from the open page and say only the number

- Status: Accepted (from the agreed roadmap)
- Date: 2026-12-27 · Milestone: after M7
- Question: How does a person learn that work waits?
- Context: The work waits for hours when nobody looks at the page.
- Decision: The title of the tab counts what waits. If the person asked for it, the browser shows one notice for each request, only while they look elsewhere. It says "I-0003 needs you" and nothing about the work.
- Alternatives considered: Email or chat (another service would get to know the work). Notices with the page closed (needs a service outside this computer).
- Impact: The page has to be open in a tab. Each browser asks for permission once for localhost and once for 127.0.0.1.
- Revisit when: People keep missing requests.

## AUTO-ADR-123: The files of Spec Kit are listed, and approved artifacts carry a tick

- Status: Accepted (asked for by the owner)
- Date: 2026-12-28 · Milestone: after M7
- Question: Where does a person see what Spec Kit wrote, and what is already approved?
- Context: The page showed one document for each stage. Research, data model, quickstart and contracts were written but shown nowhere. A review also lists what earlier reviews approved, without a mark.
- Decision: The Artifacts page lists every file Spec Kit wrote in a live run. A practice run says that it does not use Spec Kit. In a review, a green tick marks what an earlier review approved in exactly this version, and a grey tick what was opened.
- Alternatives considered: Ticking everything once the review is approved (the dialog is closed by then, and the Artifacts page shows it). Adding the files to what G4 approves (changes what an approval means, so the owner decides).
- Impact: The four kinds of files that were hidden can be read before G4, but the approval does not cover them.
- Revisit when: The owner wants G4 to cover them.

## AUTO-ADR-124: Paid work starts only when Claude Code is signed in

- Status: Accepted (from the agreed flow)
- Date: 2026-12-28 · Milestone: after M7
- Question: When does a person learn that no agent can run?
- Context: The first agent failed after the start, and the iteration was blocked.
- Decision: Before a live iteration starts, the service asks `claude auth status`. If nobody is signed in, or the program is missing, nothing starts and the message says what to run. Only that one field of the answer is read. An answer that cannot be understood does not stop the start.
- Alternatives considered: Checking when the service starts (a sign-in can end later). Making a small paid call (costs money).
- Impact: The start of a live iteration takes a moment longer. Resuming is not checked.
- Revisit when: The command changes its answer.

## AUTO-ADR-125: The approval of the plan covers the research, data model, quickstart and contracts

- Status: Accepted (decided by the owner)
- Date: 2026-12-28 · Milestone: after M7
- Question: Should G4 cover the files Spec Kit writes beside the plan?
- Context: The plan refers to these files and rests on them. They could be read since AUTO-ADR-123, but the approval said nothing about them.
- Decision: G4 records the fingerprint of each of them, as it does for the artifacts. Each is a tab in the review. The approval is refused if one of them changed after the review opened. Where artifacts have to be read before an approval, these count too.
- Alternatives considered: Copying their text into the planning artifact (long, and the contracts would no longer be files). Covering them at G5 as well (nothing changes them after G4).
- Impact: A G4 review of a live run has more to read. A review that was open before this change keeps its shorter list. Practice runs have no such files.
- Revisit when: A later stage begins to change them.

## AUTO-ADR-126: The planner is told which paths are refused, and a refused plan goes back once

- Status: Accepted
- Date: 2026-12-30 · Milestone: after M7
- Question: What happens when the plan gives a work package a path it may not have?
- Context: The first agreed exercise (I-0007) stopped here. The plan asked for `.gitignore` and `tsconfig*.json`. The rule was not in the question, and the reason was not sent back. The stage was done again from the start, at full cost, with the same mistake.
- Decision: The rule stays. It is now part of the question, made from the same list that the check uses. An answer that breaks a rule for work packages goes back to the agent once, with the reasons. If the second answer is refused too, the stage fails as before.
- Alternatives considered: Allowing `.gitignore` (it can hide files from the check of what an agent changed). Removing refused paths without a word (the plan would then promise work that cannot be done).
- Impact: One more agent run in the rare case, instead of a whole planning stage.
- Revisit when: Plans are still refused after the second answer.

## AUTO-ADR-127: Unit tests that come later are run too, also in the Playwright image

- Status: Accepted
- Date: 2027-01-01 · Milestone: after M7
- Question: How does the tool run unit tests that did not exist when the checks were set?
- Context: In the first exercise (I-0007) the agents added 84 unit tests and the script for them. The checks had been set before, from a starter without that script, so only the pipeline ran the tests. In the Playwright image they would all have failed: its Node 26 has a `localStorage` of its own, which hides the one of jsdom. The pipeline uses Node 22.
- Decision: The suggestion always has the unit tests. Without a script it is `npm run test --if-present`, which passes without running anything. In Playwright images from 1.50, `NODE_OPTIONS=--no-experimental-webstorage` is set. Checks that a person has already saved stay as they are.
- Alternatives considered: A test script in the starter (it has no test library). A second image for the unit tests (one more download and installation). The option in all images (an older Node does not know it and would not start).
- Impact: Failing unit tests are found before G5 and go back to the agents. A workspace with saved checks needs the line added by a person.
- Revisit when: The option is removed from Node, or the starter gets a test library.

## AUTO-ADR-128: Test results reach a requirement by its id, through report files in fixed folders

- Status: Accepted
- Date: 2027-01-02 · Milestone: roadmap stage 1 (A10)
- Question: How does the engine know whether a requirement is met, without asking an agent?
- Context: At G5 a person saw that all checks passed, but not which requirement was tested. The plan asks for report files that a repository names, which is one more thing to fill in for each workspace.
- Decision: Each requirement gets a sentence saying when it is broken, which G1 approves with the document. Agents begin the name of a test with the id of its requirement. The engine reads JUnit reports from `reports/tests` of a page and the usual folders of Maven and Gradle. Reports in the repository are removed first, and links are not followed. Without a report, with a damaged one, or without a test that names it, a requirement is not known. It is never an error. Nothing is called shown until it was also broken on purpose (A11). A person can decide a result at G5 with a note, and it is marked as theirs.
- Alternatives considered: A field for the report files (the folders are the same nearly everywhere). Letting the reviewing agent say what is met (an agent may object and never approve).
- Impact: Results for new iterations only. Older ones say that nothing was recorded. A package with results cannot be opened by an older version of the tool.
- Revisit when: A project cannot write its reports to these folders.

## AUTO-ADR-129: A person opens the page that was checked, under a host name of its own

- Status: Accepted
- Date: 2027-01-02 · Milestone: roadmap stage 2 (A15)
- Question: How can a person try a built page before approving it, without giving unapproved code a way to the control panel?
- Context: The page is code that agents wrote. Cookies do not know about ports, so a page on another port of 127.0.0.1 would receive the session of the control panel. The plan asks for a second build of the reviewed commit.
- Decision: When verification passes, the engine keeps the page that the checks built (`dist`, `build` or `out`) for that commit. There is no second build, so a person tries exactly what was checked. A small server in the engine shows it on a free port of this computer at `preview-<code>.localhost`, with a different name for each version. The page may only talk to itself and cannot install a service worker. It is there only while G5 waits for that commit, and closes after 30 minutes without use. Links among the built files are refused. If the checks build nothing, G5 says so, and nothing fails.
- Alternatives considered: Building again in a container when a person asks (slower, and it might differ from what was checked). A sandboxed frame (the page needs `localStorage`). One host name for all previews (versions would share what they store).
- Impact: Works without set-up if the build is among the checks. A page that needs a backend, or loads something from another address, shows less here than when it is installed. The policy cannot stop the page from sending the browser to another address.
- Revisit when: A starter for the backend exists (A17), or a browser stops sending `.localhost` names to this computer.
