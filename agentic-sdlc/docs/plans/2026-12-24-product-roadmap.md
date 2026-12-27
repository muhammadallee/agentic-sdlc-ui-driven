# Product roadmap: implementation plan

> **Status, 27 December 2026: started.** The owner said to go ahead. The [agreed setup flow](../meetings/2026-12-25-setup-flow/agreed-flow.md) is built first. Task 2 (A3) and the choice in task 3 (A2) came with its first part. A4, A6, A13, A14 and R1 to R7 are built, A5 waits for the owner's agreement, and A8 waits for the real systems. The [handoff](../m7/handoff.md) says what differs from this plan. For the open decisions, the recommendations below are used until the owner says otherwise. Paid runs, downloads, real GitLab and Oracle, commits and pushes are still asked for each time.
>
> **For agentic workers:** use superpowers:executing-plans or superpowers:subagent-driven-development, as the owner chooses. Steps use checkboxes (`- [ ]`). Read "Picking this up later" first.

**Goal:** Help one developer turn an idea into working software, see what has been proved, control the cost, and decide what reaches their repository.

**Architecture:** The engine keeps deciding. New facts (where checks run, repeated failures, requirement results) are recorded by the engine or a person, never by an agent. Existing states and pages are reused where they fit.

**Tech stack:** Node and TypeScript, zod, better-sqlite3, Fastify, React with Vite and Tailwind, vitest, Playwright, Docker or Podman, GitLab, Oracle.

**Spec:** the review of 23 December: [findings](../meetings/2026-12-23-product-review/findings.md) (F1–F21), [actions](../meetings/2026-12-23-product-review/action-items.md) (A1–A18, R1–R7, D1–D5), [roadmap](../meetings/2026-12-23-product-review/roadmap.md).

**How exact it is:** stage 0 and the small repairs are ready to build. Stage 1 fixes the data and the rules. Stages 2 and 3 are outlines on purpose: the two real runs will change them, so each gets its own detailed plan when it begins.

---

## 1. The plan on one page

| Stage | What the owner gets | Work | Paid agent runs | It is done when |
|---|---|---|---|---|
| **0. Finish one** | Two real pieces of software, finished and merged | A1–A8 | A7 only | Both exercises are merged, both merged versions pass the agreed checks, and the engine was not changed in between. The cost of every attempt is written down |
| **1. See what you approve** | A result for each requirement, and a review built on it | A9–A14 | none | In a review with one failed and one unknown requirement, the owner can name both and say what **Approve** will do. GitLab 16.8 and Oracle 19c pass their tests |
| **2. Try it, then go faster** | Open the frontend before approving. A shorter road for harmless changes | A15, A16 | A16 | The promised task was done in the preview. One harmless change took the short road, and one that stopped being harmless was sent back |
| **3. Whole systems** | Frontend and backend from one iteration | A17, A18 | both | Both parts work together after a merge. The trial of the second opinion is counted |
| **Any time** | Clearer pages | R1–R7 | none | See section 5 |

### Decisions for the owner

| # | Question | Recommended | Needed before | Answer |
|---|---|---|---|---|
| D1 | Pause new features until stage 0 is done? | Yes, but let A13 (notices) and A14 (architecture page) go ahead. They are small, cost nothing, and help during the real runs | Any stage 1 work | open |
| D2 | Run checks in a container by default? This replaces decision 058 | Yes, once A1 has passed on Windows. Until then ask once per repository | A2 | open |
| D3 | Permission and a spending ceiling for each paid run? | Always, also for a repeat | A7 | open |
| D4 | Where can GitLab 16.8 and Oracle 19c be tested? | Only the owner can arrange it | A9 | open |
| D5 | A label on practice runs? The design rule forbids it now | Yes | R2 | open |
| D6 | May the installation step of a container use the network? See task 2 | Yes, for the install command only, with install scripts off | Task 2 | open |
| D7 | Proving that a check notices broken code costs one extra check run per requirement. Is that acceptable? | Decide after stage 0, when real check times are known | A11 | open |

D6 and D7 are new. They came up while this plan was checked against the code.

### Not planned

Several people on one server, deployment, databases other than Oracle, other agents that write code, a preview with a database, and more features for the service catalogue.

### Order

```text
Task 1 (A1) ─> Task 2 (A3) ─> Task 3 (A2) ─┐
Task 4 (A4) ───────────────────────────────┤
Task 5 (A5) ─> owner agrees to the checks ─┼─> Task 7 (A7), paid ─> stage 1 (A10, A11, A12) ─> stage 2 ─> stage 3
Task 6 (A6) ───────────────────────────────┘
Task 8 (A8) ─> D4 ─> A9
A13, A14 and R1–R7 depend on nothing. A13 and A14 wait only for D1.
```

---

## 2. Picking this up later

1. Read the root `CLAUDE.md`, the end of `docs/m7/handoff.md`, and this file.
2. Run `git status` and `git log -5`. This plan was written against commit `353fd0b`. File and line references may have moved.
3. Check the answers in the table above. An open decision stops the task that needs it, and only that task.
4. Do one task at a time, tick its steps, and add a checkpoint to `docs/m7/handoff.md`.

**Leave these alone:** `audit/`, `agentic-sdlc-codex-audit.md`, `UI/`, `Sample-UI/`, the five modified `docs/m6/evidence/screens/01–05*.png` and `docs/m6/evidence/verification-run.txt`. The service on 127.0.0.1:4317 belongs to the owner.

### What the code already has

| Finding | What it changes |
|---|---|
| `engine/test/check-container.test.ts` already tests real containers: host file, service environment, network, a hanging check. It runs only when `AGENTIC_TEST_CONTAINER_RUNTIME` is set, and has never run with Docker on Windows | A1 is mostly running and extending tests, not building |
| The network of a container is already off by default (`CheckContainer` in `engine/src/live/repositories.ts`) | Only the guide's example has to change |
| The example runs `npm ci`, which needs the network. Taking out `bridge` alone breaks it | A3 needs an install step of its own (task 2, D6) |
| An agent may write `.npmrc`. It is not in `PROTECTED_SEGMENTS` in `engine/src/live/work-packages.ts` | It must be protected before an install step gets the network |
| The engine stops when the *code* is unchanged (`unconverged.json`), and when a stage *crashes* twice in the same way. It does not compare failures of the checks | A4 adds that comparison |
| The pass limit is 3. After that, a person allows one pass at a time | Most of a long loop happens in those extra passes, so the manual fix page must also say that an old failure came back |
| Bug fixes can already leave out stages (`omitStages` in `engine/src/engine/engine.ts`) | A16 extends this instead of adding a second way |
| A gate record keeps the hashes of guidelines, not of the approved files | R6 has to add them before the fingerprints can move |
| Cookies are shared between ports of the same address | A preview on another port of 127.0.0.1 would receive the session cookie. A15 needs another host name |

---

## 3. Global constraints

- The service listens on this computer only. Secrets never appear on a page, in a file, a log or an address.
- No live Claude, GitLab, Oracle or publishing action without the owner's permission for that action. Every paid run also needs a ceiling.
- Never touch the GitLab project `GLwebgoat`. Do not reuse the stored GitLab token. The owner enters a new one.
- Do not change `policy.yaml` or existing files in `guidelines/`. A changed guideline withdraws approvals of open iterations.
- G3 whenever architecture is touched, G5 and the merge always stay with a person.
- Only the engine or a person sets a result. An agent can object and never approve.
- Each bug fix or feature starts with a test that fails.
- New optional fields in `IterationDoc` must be optional: older iterations and packages from other computers do not have them.
- Text on the page is plain. A button says what it does.
- A decision made on the way goes into `docs/decisions/auto-adrs.md` (next number: AUTO-ADR-111) and `summaries.txt`, then `node scripts/build-decisions.mjs` and `--check`.
- Stage files by name, never `git add -A`. Commit after each task. Push when the owner asks.

### Checks after each task

Run what the task touched while working. Before the commit of a task that changes engine code, run all of it. This computer has 16 GB, so run at most two parts side by side.

| Part | Command, from its folder |
|---|---|
| Engine | `npx vitest run --shard=1/2 --maxWorkers=2`, and the same with `2/2` |
| API | `npx vitest run --maxWorkers=2` |
| CLI | `npx vitest run --maxWorkers=1` |
| UI | `npx vitest run --maxWorkers=2` |
| Browser, in `ui` | `npx vite build`, then `npx playwright test --workers=2` |
| All parts, from the root | `pnpm typecheck`, `pnpm lint`, `pnpm schemas:check` |

The browser tests overwrite older evidence screenshots. Put the earlier versions back afterwards, and keep the five modified ones as they were before the run.

### Review focus

These are the situations most likely to cause trouble that the actions do not name. Each has a test in the task shown.

1. **The same failure with other times, folders or line numbers** must count as the same failure (task 4).
2. **A practice run told to fail several times** must not be stopped as going round in circles (task 4).
3. **A repository address that changes after the owner answered** must be asked about again (task 3).
4. **An iteration or package from an older version** must still open, without the new fields (tasks 4 and 6, A10).
5. **Two tabs of the page, or notices that were refused** must give one notice or none, and never an error (A13).

---

## 4. Stage 0: finish one

### Task 1: Prove the container on Windows (A1, F4)

**Files:** modify `engine/test/check-container.test.ts`, `docs/m6/risk-assessment.md` (R1). Create `docs/m7/evidence/container-windows.md`.

**Produces:** a dated record of what was proved, with the Docker version. Task 3 and D2 depend on it.

- [ ] **Step 1:** Check that Docker answers: `docker version`. Pulling an image is a download, so ask the owner first and give the name and size: `docker.io/library/node:22-bookworm-slim`.
- [ ] **Step 2:** Run the existing tests as they are, from `engine/`: `AGENTIC_TEST_CONTAINER_RUNTIME=docker npx vitest run test/check-container.test.ts`. Write down each result. A failure here is the finding this task exists for, so fix the cause and not the test.
- [ ] **Step 3:** Add to the group `with real containers`:
  - `it('the check cannot reach an address that works outside')`: first assert that `https://registry.npmjs.org/` answers from this computer, then that the same request fails inside. Skip with a clear message when this computer is offline.
  - `it('files a check writes can be cleaned up afterwards')`: a check writes into `/work/dist`, and afterwards the scratch folder is gone.
  - `it('quick checks run in the container too')`: call `implementationRunner` with one quick check that fails outside a container, and expect it to pass.
- [ ] **Step 4:** Prove the stopped runtime for real. Ask the owner before stopping Docker Desktop, because other containers may be in use. Then run a check that would write a marker file. Expect the iteration to block with "Nothing was run on this computer instead" and no marker file. Pointing `DOCKER_HOST` at a closed port proves the same without stopping anything, so prefer it if the owner is using Docker.
- [ ] **Step 5:** Write the record, update R1, commit: `test: checks in a container are proved on Windows`.

**Done when** a check fails to read a test file, to reach the address and to find the test token, and nothing runs outside when Docker is unavailable.

### Task 2: Install with the network, check without it (A3, F5, D6)

**Files:** modify `engine/src/live/{repositories,service,verification,implementation,work-packages}.ts`, `docs/{how-to-guide,reference}.md`. Test in `engine/test/{check-container,work-packages}.test.ts`.

**Why it is more than a change to the guide:** see "What the code already has". The checks share one checkout, so what an install step puts in `node_modules` is there for the checks that follow.

**Interfaces, produced:**

```ts
// repositories.ts, in CheckContainer
prepare: z.array(z.array(z.string().trim().min(1)).min(1)).max(5).default([]),
// verification.ts
export function runPrepare(container: CheckContainer, runtime: string[], cwd: string, timeoutMs: number, signal: AbortSignal): Promise<string | null>;
```

`runPrepare` runs each `prepare` command in the same image and checkout with `--network bridge`, and stops at the first failure. `checks` and `quick_checks` keep `container.network`.

- [ ] **Step 1:** Write the failing tests:
  - `'prepare runs with the network and the checks run without it'`: with the stand-in runtime, prepare `[['npm','ci','--ignore-scripts']]` and check `[['npm','test']]`. The first call has `--network bridge`, the second `--network none`.
  - `'a failed prepare is reported and no check runs'`: one call, `passed` is false, and the findings name `prepare 1`.
  - `'prepare also runs before the quick checks'`.
  - `'an agent may not write files that steer an installation'`: `isProtectedPath` is true for `.npmrc`, `.yarnrc.yml` and `.pnpmfile.cjs`, also in a subfolder.
  - Update the existing test of the parsed defaults, which now includes `prepare: []`.
- [ ] **Step 2:** Run them and see them fail.
- [ ] **Step 3:** Implement. Add the three file names to `PROTECTED_SEGMENTS`.
- [ ] **Step 4:** Run the tests and see them pass.
- [ ] **Step 5:** Try the starter project without any agent. Make a project from `templates/frontend-react` in a scratch folder and run its lint, type check, build and browser tests in the container, without the network. The image needs the browser that belongs to the pinned Playwright version (1.66.1 today). Expected image: `mcr.microsoft.com/playwright:v1.66.1-noble`. Confirm that it exists and has Node 22 or later before asking to download it. This is the kind of fault that stopped the $13 run, and here it costs nothing.
- [ ] **Step 6:** Replace the example in step 5 of the guide:

```json
"quick_checks": [["npm", "run", "lint"], ["npm", "run", "typecheck"]],
"checks": [["npm", "run", "lint"], ["npm", "run", "typecheck"], ["npm", "run", "build"], ["npm", "run", "e2e"]],
"container": { "image": "mcr.microsoft.com/playwright:v1.66.1-noble", "prepare": [["npm", "ci", "--ignore-scripts"]] }
```

Explain in a paragraph of its own: `prepare` may use the network and is only for installing. `"network": "bridge"` gives the network to the checks too, so the new code could send out what it can read and reach other machines in your network. Use it only for code you trust.

- [ ] **Step 7:** Record the decision (D6) and commit: `feat: a container installs with the network and checks without it`.

**Known limit:** Maven and Gradle run plugins while they download, and database tests may start containers of their own. `prepare` does not solve that. It belongs to A17.

### Task 3: Ask once where checks run (A2, F4, D2)

**Files:** create `engine/src/live/check-place.ts`, `engine/test/check-place.test.ts`, `ui/src/components/CheckPlaces.tsx`, `ui/test/check-places.test.tsx`. Modify `engine/src/engine/engine.ts`, `engine/src/live/service.ts`, `api/src/server.ts`, `ui/src/api.ts`, `ui/src/components/{WorkspacesView,IterationView}.tsx`, both guides.

**Interfaces, produced:**

```ts
export type CheckPlace = { place: 'container'; image: string } | { place: 'this_computer' };
export interface CheckPlaceView {
  role: RepositoryRole;
  /** The file wins over the page, as it does for the source. */
  decided_by: 'file' | 'person' | null;
  answer: CheckPlace | null;
  actor_id: string | null;
  at: string | null;
}
// Engine
checkPlaces(workspaceId: string): CheckPlaceView[];
setCheckPlace(actor: Actor, workspaceId: string, role: RepositoryRole, input: unknown): CheckPlaceView[];
```

API: `GET /api/v1/workspaces/:id/check-places` and `PUT /api/v1/workspaces/:id/check-places/:role`.

**Rules:**

- The answer is about this computer, so it is stored in the `preferences` table under `check_place:<workspace id>:<role>`, together with the repository address. It is not part of `IterationDoc` and does not travel in a package.
- A `container` in the workspace file is an answer. No container in the file and no stored answer means: not decided.
- Another address is another repository, so the question comes back.
- Only an owner can choose "this computer". An owner or operator can choose a container.
- A container chosen on the page never gets the network for its checks. That stays in the file.
- It is asked before implementation starts, for the repositories in the approved plan, so no money goes into code that cannot be checked. The iteration blocks with `PhaseBlockedError`, and the page shows the question instead of only the message.
- Choosing never falls back from a container to this computer.

- [ ] **Step 1:** Write the failing engine tests: `'no check runs before the question is answered'`, `'quick checks wait for it too'`, `'the answer survives a restart'` (close and open the engine on the same folder), `'another repository is asked separately'`, `'a changed address asks again'`, `'an operator cannot choose this computer'`, `'the file wins over the page'`, `'an exported package does not contain the answer'`.
- [ ] **Step 2:** Implement the engine part, then see the tests pass.
- [ ] **Step 3:** Write the failing API tests: a viewer gets 403, a wrong role or image gets 400, a valid answer comes back.
- [ ] **Step 4:** Implement the routes, then see the tests pass.
- [ ] **Step 5:** Write the failing page tests, then build `CheckPlaces`. Text:
  - Heading: **Where should the checks run?**
  - "The checks run code that agents wrote."
  - **In a container (recommended)**: "The code cannot see your files or use your network. Needs Docker or Podman." Asks for the image.
  - **On this computer**: "The code runs as you and can read and change your files. Choose this only for a repository you trust."
- [ ] **Step 6:** Show it on the workspace page, where it can be changed later, and on an iteration that waits for it.
- [ ] **Step 7:** Record the decision that replaces 058. After task 1 has passed, the container is preselected. Commit: `feat: ask once per repository where checks run`.

**Migration:** repositories that run on this computer today will be asked once. Say so in the guide.

### Task 4: Stop when the work goes in circles (A4, F3)

**Files:** create `engine/src/live/progress.ts`, `engine/test/progress.test.ts`. Modify `engine/src/live/verification.ts`, `engine/src/engine/{phase-runner,types,engine}.ts`, `ui/src/types.ts`, `ui/src/components/ManualFixPanel.tsx`. Test also in `engine/test/{verification,live-engine}.test.ts` and `ui/test/manual-fix-panel.test.tsx`.

**Interfaces, produced:**

```ts
// progress.ts
export function failureKeys(source: string, output: string): string[];
export function repeats(history: readonly (readonly string[])[]): number | null;
// phase-runner.ts: verification: { passed, findings, failed?: string[] }
// types.ts, IterationDoc:
failed_passes?: { pass: number; keys: string[] }[];
```

`source` is `frontend:check 2`, `backend:rule` or `frontend:prepare 1`. Work that converge reports as missing gets the key `missing:<approved quote>`, because the model words the item differently each time while the quote stays the same.

The rule and the cleaning of the text are the decision here, so they are given in full:

```ts
const NOISE: readonly [RegExp, string][] = [
  [/\u001b\[[0-9;]*m/g, ''],
  [/\d{4}-\d\d-\d\d[T ][\d:.]+Z?/g, '<time>'],
  [/\S*I-\d{4,}-verify-[^\\/\s]+[\\/]/g, ''],
  [/\b\d+(\.\d+)?\s?(ms|s)\b/g, '<duration>'],
  [/\b(?=[0-9a-f]*\d)[0-9a-f]{7,64}\b/g, '<id>'],
  [/:\d+(:\d+)?\b/g, ''],
];
const FAILING = /\b(error|fail(ed|ure)?|not ok|expected|cannot|exception)\b|[✗✘×]/i;

export function failureKeys(source: string, output: string): string[] {
  const lines = output.split('\n').map((line) => NOISE.reduce((text, [noise, by]) => text.replace(noise, by), line).trim()).filter(Boolean);
  const failing = lines.filter((line) => FAILING.test(line));
  return [...new Set((failing.length > 0 ? failing : lines.slice(-5)).map((line) => `${source}: ${line.slice(0, 200)}`))].sort();
}

/** The index of an earlier pass whose failures have all come back, or null. Fewer failures than before is progress. */
export function repeats(history: readonly (readonly string[])[]): number | null {
  const last = new Set(history.at(-1));
  const found = history.slice(0, -1).findIndex((earlier) => earlier.length > 0 && earlier.every((key) => last.has(key)));
  return found < 0 ? null : found;
}
```

**Behaviour:**

- The engine adds the keys to `failed_passes` when a live verification fails.
- Passes left and `repeats` finds an earlier pass: the iteration blocks. "Pass 3 failed in the same way as pass 1, so no more money is spent on it. Say what should be done differently, or cancel."
- No passes left: it goes to the manual fix page as today, and that page says which earlier pass failed in the same way.
- **Continue** after such a stop, and a fix by hand, both empty `failed_passes`. Allowing one more pass keeps it.
- Results without `failed`, such as practice runs, are never compared.

- [ ] **Step 1:** Write the failing tests for `progress.ts`:

```ts
expect(repeats([['a'], ['a']])).toBe(0);
expect(repeats([['a'], ['b'], ['a']])).toBe(0);
expect(repeats([['a'], ['b'], ['c'], ['b']])).toBe(1);
expect(repeats([['a', 'b', 'c'], ['a']])).toBeNull();
expect(repeats([['a'], ['a', 'b']])).toBe(0);
expect(repeats([['a']])).toBeNull();
expect(failureKeys('frontend:check 1', 'Error: no list (12ms) at src/a.ts:10:4'))
  .toEqual(failureKeys('frontend:check 1', 'Error: no list (15ms) at src/a.ts:12:9'));
```

- [ ] **Step 2:** Implement `progress.ts` and see them pass.
- [ ] **Step 3:** Write the failing engine tests with a scripted agent: the same failure twice stops before a third implementation, A-B-A-B stops at the return of A, three failures that become one go on, the same after closing and opening the engine, **Continue** allows a new pass and gives the note to the agent, an iteration without the field still works, and a practice run with `verify_failures: 2` still finishes.
- [ ] **Step 4:** Implement in `verification.ts` and `engine.ts`, then see them pass.
- [ ] **Step 5:** Add the sentence to the manual fix page, with a test.
- [ ] **Step 6:** Take the recorded output of iteration I-0013 as a fixture if it is still on this computer, with names and addresses removed, and check that it would have stopped. Say in the handoff if it is gone.
- [ ] **Step 7:** Record the decision, commit: `feat: stop when an old failure comes back`.

### Task 5: Agree on the two exercises (A5, F1)

**Files:** create `docs/live-runs/exercises.md` and `docs/live-runs/checks/{bookmarks,tags}.spec.ts` with a small `playwright.config.ts`.

The agents never see these checks. They run against the merged version. The request therefore names every label that the checks rely on.

**Exercise 1, request:**

> A page for my bookmarks. A form has the fields "Title" and "Address" and the button "Save bookmark". Saved bookmarks are in a list, newest first, and each title links to its address. Each bookmark has a button "Delete" followed by its title, for example "Delete Weather". An address that does not start with http:// or https:// is refused with the message "Enter an address that starts with http:// or https://", and nothing is saved. Without bookmarks the page says "No bookmarks yet". Bookmarks are kept in this browser and are still there after a reload. There is no server and no sign-in.

**Exercise 2, request, on the merged result:**

> Add tags to the bookmarks. The form gets the optional field "Tags", separated by commas. Each bookmark shows its tags. A field labelled "Filter by tag" has "All" and every tag in use, and shows only the bookmarks with the chosen tag. Bookmarks saved before this change stay and have no tags. The filter does not have to survive a reload.

- [ ] **Step 1:** Write `bookmarks.spec.ts`: empty text, save, order, link target, reload, delete and its reload, and a refused `javascript:` address that leaves the list unchanged.
- [ ] **Step 2:** Write `tags.spec.ts`: everything from the first file still passes, two tags given with spaces, the filter shows one of two, "All" shows both, and a bookmark saved with the version of exercise 1 is still there. For the last one, save with the first merged build, then serve the second build at the same address with the same browser profile.
- [ ] **Step 3:** Check the checks. Write a tiny page by hand outside the repository, see it pass, then break one promise at a time and see the right check fail.
- [ ] **Step 4:** The owner reads both requests and the list of checks, and agrees or changes them. **Nothing is spent before that.** Write the date of the agreement in `exercises.md`.
- [ ] **Step 5:** Commit: `docs: the two live exercises and their checks`.

### Task 6: A record for every live run (A6, F1)

**Files:** create `engine/src/engine/run-record.ts`, `engine/test/run-record.test.ts`. Modify `engine/src/engine/engine.ts`, `api/src/server.ts`, `cli/src/dc.ts`, `docs/reference.md`. Records are kept in `docs/live-runs/records/`.

**Interfaces, produced:**

```ts
export interface RunRecord {
  iteration_id: string; title: string; state: string; mode: 'live' | 'simulated';
  started_at: string | null; ended_at: string | null;
  /** `reserved` belongs to agents that were interrupted. Their real cost is not known. */
  cost_usd: { spent: number; reserved: number; limit: number };
  agent_runs: { total: number; failed: number; interrupted: number };
  passes: { used: number; max: number; repeated_failures: number };
  time_ms: { total: number; working: number; waiting_for_person: number };
  interruptions: number;
  fixes_by_hand: number;
  /** Null until requirement results exist (A10). */
  unknown_requirements: number | null;
}
export function runRecord(doc: IterationDoc, rows: { jobs: JournalRows['jobs']; agent_runs: AgentRunRecord[] }, events: readonly EngineEvent[], now: string): RunRecord;
export function renderRunRecord(record: RunRecord): string;
```

`Engine.runRecord(iterationId)`, `GET /api/v1/iterations/:id/record`, and `dc record <iteration>`, which prints Markdown. The Markdown ends with four empty lines for the owner: my minutes, was the change wanted, what I changed by hand, what I would do differently.

Waiting time is worked out from the events: the state after each event comes from the table in `state/transitions.ts`. For `@previous`, keep the state from before the pause or the stop.

- [ ] **Step 1:** Write failing tests with made-up events: one abandoned run and one that was paused, interrupted and resumed. Compare every number with a sum done by hand in the test. Add a record of an iteration without `failed_passes`.
- [ ] **Step 2:** Implement, then see them pass.
- [ ] **Step 3:** Add the route and the command, each with a test.
- [ ] **Step 4:** Run one abandoned and one resumed practice run, and compare their records with a clock and the event log.
- [ ] **Step 5:** Commit: `feat: a record of what a run cost and how long it waited`.

### Task 7: The two real runs (A7, F1, F2) · paid

**Needs:** tasks 1–6, D2, D3, and the owner's agreement from task 5.

- [ ] **Step 1:** Prepare without cost. Create an empty frontend repository with a pipeline, a new workspace, the container settings from task 2 and the answer from task 3. The owner enters a new GitLab token. Do not reuse iteration I-0013.
- [ ] **Step 2:** Write down the engine's commit, the model and the settings in the run record. From here on the engine does not change.
- [ ] **Step 3:** Ask for permission for run 1, with a ceiling. The earlier attempt spent about $13 without finishing, so a ceiling of $15 is a starting point and not an estimate. The owner decides at every gate.
- [ ] **Step 4:** Run exercise 1. After every stop, save the record. If the ceiling is reached, stop and ask. Do not raise it alone.
- [ ] **Step 5:** After the merge, run `bookmarks.spec.ts` against the merged commit.
- [ ] **Step 6:** Ask for permission and a ceiling for run 2, then do the same with `tags.spec.ts`.
- [ ] **Step 7:** The owner uses the result for a day and fills in the four lines of each record.
- [ ] **Step 8:** Write `docs/live-runs/what-we-learned.md`: cost, waiting time, repeated failures, and what surprised us. Then go through stages 1 to 3 of this plan again with the owner.

**If an engine fault stops a run:** save the record as abandoned, fix the fault with a test, and start both exercises again. Each new start needs a new permission.

**Done when** both are merged, both pass, and the same engine commit made both.

### Task 8: Tests for the target systems (A8, F6)

**Files:** create `engine/test/targets/{gitlab,oracle}.test.ts` and `docs/live-runs/target-systems.md`. Modify `engine/test/fixtures/fake-gitlab.ts` only where a behaviour is missing.

The same tests run against a stand-in by default, and against a real system when `AGENTIC_TARGET_GITLAB_URL` or `AGENTIC_TARGET_ORACLE_PROFILE` is set. Tokens and passwords come from the credential store and never from these variables. The real tests refuse to start unless the group or schema name contains `sandbox`.

| System | Test | The stand-in misbehaves by |
|---|---|---|
| GitLab | It reports version 16.8 | reporting another version |
| GitLab | A merge of another commit than the reviewed one is refused | accepting it |
| GitLab | A failed pipeline blocks publishing | reporting the pipeline as passed |
| GitLab | An interrupted release goes on and makes nothing twice | losing the reply after creating the tag |
| GitLab | A second release leaves the first tag alone | moving the first tag |
| Oracle | It reports version 19 | reporting 23 |
| Oracle | The migrations run on an empty schema | reporting success without creating the table |
| Oracle | A query gives the expected rows | returning one row less |

- [ ] **Step 1:** Write the tests with their fixed examples, and see them pass against the stand-ins.
- [ ] **Step 2:** For each row, switch on the misbehaviour and see that test fail. Keep these as tests that expect the failure.
- [ ] **Step 3:** Write down for the owner what is needed (D4): versions, rights, an empty group and an empty schema.
- [ ] **Step 4:** Commit: `test: what GitLab 16.8 and Oracle 19c have to do`.

---

## 5. Small repairs, any time

Each is one commit, with a page test and a look at 390, 1280 and 1920 px.

| # | Change | Files | Done when |
|---|---|---|---|
| R1 | One list of stages for both pages. Visual Flow draws Backend, Frontend and Tests as parts of "Build", and counts what Details counts | `ui/src/flow.ts` (`progress`, `buildFlow`), `PhaseTimeline.tsx`, `LiveFlow.tsx` | Both pages show the same names and the same number for a feature, a fix and a change to existing code |
| R2 | The label "Practice run" beside the title. In Details: "This is a practice run, so no agent was called." A live run without agents keeps the present sentence. Needs D5 | `IterationView.tsx`, `DetailsView.tsx`, `ui/DESIGN.md` line 83 | Both sentences have a test |
| R3 | The message with the button stays. Remove the same news from the chip and the stage card, and keep the colour and the status | `IterationView.tsx`, `LiveFlow.tsx` | "Needs you" is said in one sentence on the page. The queue keeps its group |
| R4 | At **Authorize release**: "This publishes without asking again once every job has passed." The rest of the paragraph stays above | `ReleaseCenter.tsx` | The sentence is directly at the button and linked to it for screen readers |
| R5 | Move the timing chart to Details with the title "Time and cost". Remove the zone names and numbers. **Trace the path** and its animation stay | `LiveFlow.tsx`, `DetailsView.tsx` | Tracing still works, and the lines still reach their stages |
| R6 | Keep `artifact_hashes` in the gate record, and show them under "Decisions" in Details. At **Approve**: "If any of these files change, you will be asked again." | `engine/src/engine/{types,engine}.ts`, `GateDialog.tsx`, `DetailsView.tsx` | An approval shows its fingerprints. One from before says that they were not kept |
| R7 | Plain words: gate → review, converge → final check, execution telemetry → time and cost, fingerprints → file versions. G1 to G5 stay as short names | all of `ui/src`, both guides | None of the old words is on a page. Names in the API and the code do not change |

Do R1, R5 and R7 together or in that order, because they touch the same lines.

---

## 6. Stage 1: see what you approve

Begin with what stage 0 taught. A13 and A14 can go first if D1 allows it.

### A13: Notices when you are needed (F12)

**Files:** create `ui/src/useNotices.ts`, `ui/test/notices.test.tsx`. Modify `ui/src/{App.tsx,flow.ts}`, `SettingsView.tsx`. Add a browser test.

- `decisionKey(iteration: Iteration): string | null` in `flow.ts` names each separate request for a person. Today `request()` in `App.tsx` covers only gates and questions. The new one also covers the architecture choice, the placement choice, a new approval, a fix by hand and a stop.
- The tab title is `(2) <title>` while two iterations need the owner, and goes down after an answer.
- The browser asks for permission only after the owner presses **Tell me when I am needed**. Refused or not supported: the count still works, and Settings says why there are no notices.
- The text is "I-0003 needs you". Titles of work do not go to the lock screen or the notification centre.
- One notice per key, only while the page is in the background. Keys that were shown are kept in `localStorage`, and the key is also the notice's `tag`, so two tabs give one notice.
- A click brings the page forward and opens that decision.

**Tests:** in the background one notice, none after a reload, none in the foreground, two tabs one notice, the count goes down, permission refused gives no error.
**Limit to say in the guide:** the page has to be open in a tab.

### A14: One recommendation on the architecture page (F15)

**Files:** `engine/src/architecture/catalogue.ts`, `engine/src/live/runner.ts` (`Assessment`), `engine/src/engine/{phase-runner,types,engine}.ts`, `ui/src/{types,flow}.ts`, `ArchitectureSelection.tsx`, their tests.

- The architect returns `decisive_questions`: at most three facts that are missing and would change the recommendation, each with options and what each option would change. Facts that change nothing stay in `missing_information`.
- A new value `architecture_questions` for `waiting_for`. The questions use the present question dialog. After the last answer the assessment runs once more with the answers. It may not ask again.
- The page shows, for each part: the recommendation, why, and one drawback. **Use this architecture** is the main button. **Choose differently** opens today's lists, and a different choice still needs a reason.
- Facts that change nothing are one quiet line and not a warning.

**Tests:** with a fact that changes the recommendation, the question comes first and the answer reaches the second assessment. Without one there is no question. The second assessment cannot loop. A practice run shows the new page. The API still accepts the same selection.

### A10 and A11: A result for every requirement (F7, F8)

Build these together. They are the heart of stage 1.

```ts
export interface RequirementPromise { id: string; text: string; broken_when: string }   // from the approved requirements
export type ResultValue = 'shown' | 'failed' | 'unknown';
export interface RequirementResult {
  requirement_id: string;
  value: ResultValue;
  reason: string;
  /** What it is about. If any of the three changes, this result is history. */
  about: { requirement_sha: string; checks_sha: string; code: string };
  checks: { repository: RepositoryRole; name: string; passed: boolean; failed_on_broken_code: boolean | null }[];
  set_by: 'engine' | { actor_id: string; note: string };
  at: string;
}
```

1. **Promises.** The requirements stage also returns `id`, `text` and `broken_when` for each requirement. The engine refuses a result whose ids are not all in the document. The document shows `broken_when`, so G1 approves it with the rest.
2. **Which test belongs to which requirement.** Agents put the id in the name of the test, for example `REQ-003 a saved bookmark survives a reload`. A repository can name the report files of its tests, in JUnit format. Without a report the results are unknown, with that reason. The starter project gets the report setting.
3. **Failed:** a test with the id failed on the finished code.
4. **Broken code.** For each requirement an agent proposes a small change that breaks it. The engine applies it to a throwaway copy, never to a branch, and runs the checks. It counts only when the build still works and the test with that id is reported as failed. A build that does not start proves nothing. This is the expensive part (D7).
5. **Shown:** at least one test passed, none failed, one of them failed on broken code, and G1 was approved.
6. **Unknown:** everything else, with the reason in plain words. If G1 was skipped, only a person can say more.
7. **A person** can set a result at G5 with a note. It is shown as that person's judgement.
8. **History.** The three hashes decide whether a result is current. Old results stay readable.

**Where:** new `engine/src/results/{promises,results,junit,broken-code}.ts`, a table `requirement_results` in `journal/db.ts`, the command `set_result`, and `GET /api/v1/iterations/:id/results`. The results travel in a package.

**Tests:** changing the sentence, a test or the code, one at a time, makes the affected result history. A failed test gives failed, a missing one unknown, a skipped G1 never gives shown. An agent cannot set a result. A damaged report file is unknown and not an error. Iterations without promises say "Not recorded for this iteration".

### A12: The final review, built on the results (F13)

**Files:** create `ui/src/components/RequirementResults.tsx`. Modify `GateDialog.tsx`.

G5 opens on the results: failed first, then unknown, then shown. Each has the requirement, the result, one line why, and a link to the test and its code. The documents and the changes come below. Beside **Approve**: "Approving opens and merges the merge requests. 1 requirement failed and 1 is unknown."

**Done when** a person who sees three shown, one failed and one unknown can name the last two and say what **Approve** does without opening a document. Try it with the owner.

### A9: The real target systems (F6)

Needs D4. Run the tests of task 8 against GitLab 16.8 and Oracle 19c, with the owner's permission for each system. Keep the output in `docs/live-runs/target-systems.md`, and remove the sentence about untested targets from `docs/software-design.md` only for what passed.

---

## 7. Stage 2: try it, then go faster (outline)

### A15: Try it (F14)

- **Build** the reviewed commit in the container of task 1, without the network. **Serve** only the built files from a small server in the engine, on a free port of this computer.
- **Its own host name**, such as `preview.localhost`. Another port of 127.0.0.1 would receive the session cookie. The page may only talk to itself (`connect-src 'self'`, `form-action 'self'`). It needs `localStorage`, so it cannot be locked into a sandboxed frame.
- **Test first**, before building the rest: the preview gets no session cookie, cannot call the control panel, and its host name works in Chrome, Edge and Firefox on Windows.
- It belongs to one commit. A new commit ends it, and the old address answers "This version is no longer under review".
- It stops when the review closes, after 30 minutes without use, and when the service stops.
- It is labelled "Preview with sample data". What needs a real backend stays unknown in the results.
- **Done when** the owner did the promised task in it, and the four points above have tests.

### A16: The shorter road (F9)

- **Who decides:** the agent may suggest it, a person agrees at G1, and the engine checks it. A small change is not automatically harmless.
- **First version, narrow on purpose:** style files, pictures, and `.tsx` files whose code is the same once class names, styles and visible text are removed. The engine compares the parsed code. Everything else takes the normal road.
- **What is left out:** the specification and architecture stages, through `omitStages`, which today accepts only bug fixes.
- **What stays:** requirements, a short plan, all checks, G5 and the merge.
- **The guard** runs after implementation and again before G5. If anything else changed, the iteration goes back to the specification, with the reason, before anyone can approve it.
- **Done when** a new look for an existing page takes the short road, and one that also changes a permission halfway is sent back. This needs live runs, so D3 applies.

---

## 8. Stage 3: whole systems (outline)

### A17: A starter for the backend (F10)

- `templates/backend-spring` with pinned versions, a health check, tracing, migrations for Oracle, an API contract, tests with reports, and the build wrapper.
- Decide first: how a Java build works without the network, whether database tests may use a container while checks run in one, and how the frontend gets the address of the backend.
- Try the starter without agents first, as in task 2. Then one live run with both parts.
- **Done when** both parts work together after a person approved and merged them, with no fixes by hand.

### A18: A second opinion, as a trial (F11)

- Another model looks at one unknown requirement. It is off by default, asks before each use, can only read, and stops at $1.
- It can add an objection to a review. It can never change a result or approve.
- Before asking, the page says what is sent and to whom, because the code goes to another company.
- Count useful findings and false alarms for ten uses. Then the owner decides whether it stays.

---

## 9. Risks

| Risk | What we do about it |
|---|---|
| Docker on Windows is too slow with a shared folder, above all for `node_modules` | Measure it in tasks 1 and 2 before making the container the default |
| The run fails for a new reason | That is what stage 0 is for. The record keeps the cost, and the ceiling limits it |
| The comparison of failures stops a run that was making progress | It blocks and asks. One click goes on, and the record counts these stops |
| Agents put an id on a test that proves nothing | The broken-code step exists for this. Without it a result stays unknown |
| Proving every requirement takes too long | Real check times from stage 0 decide D7. Unknown is an acceptable answer |
| GitLab 16.8 or Oracle 19c cannot be arranged | Everything else in stage 1 goes on. The product keeps saying that they are untested |
| The meeting was two AIs and no user | The owner's day with the result, and the four lines in the record, count for more than the votes |

## 10. Progress

| Item | State |
|---|---|
| D1–D7 | open |
| Stage 0: tasks 1–8 | not started |
| R1–R7 | not started |
| Stage 1: A9–A14 | not started |
| Stage 2: A15, A16 | not started, needs its own detailed plan |
| Stage 3: A17, A18 | not started, needs its own detailed plan |
