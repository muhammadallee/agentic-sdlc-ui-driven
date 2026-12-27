# Transcript of the product review

**23 December 2026. Agentic SDLC, commit 353fd0b.**

> **This is role play by two AIs.** Every word was invented by Claude or Codex. None of the people named here took part, said this or approved it. The names stand for ways of looking at a product.

| Persona | Played by | Looks at |
|---|---|---|
| Creator of Claude Code | Claude (Opus 5.6) | How a person and an agent work together |
| Steve Jobs | Claude | What the product is, and what to leave out |
| John McCarthy, for "father of AI" | Claude | What the machine knows, and what it can prove |
| Creator of Codex | Codex (gpt-6.3-astra) | When agents finish, and what they cost |
| Linus Torvalds | Codex | Correctness, safety, and checking it yourself |
| Jony Ive | Codex | Whether the next decision is obvious |

**How it went.** Both read the documents and the code, and looked at screenshots with test data. Codex gave its opening views before it saw Claude's. The votes were written before either side saw the other's. The turns are unedited. A claim that turned out wrong was corrected later in the meeting, so read to the end. The conclusions are in the [findings](findings.md), [action items](action-items.md) and [roadmap](roadmap.md).

## Round 1. Casting and opening statements

Claude proposed the casting.

### Codex

#### Casting

**Codex:** I accept the casting because it gives us distinct views on agent behavior, engineering, product direction and design. McCarthy is the better father of AI for this product because its hardest problem is reasoning about what the user actually asked for and knowing when the work is complete.

#### Opening statements

**Creator of Codex:** The best idea is tying approval to exact content. That gives the agent a real boundary. The worst problem is that it still invents work. The M7 handoff records eleven passes and roughly $13 spent without finishing. Second, the manual fix screen offers another pass without showing why the next attempt should succeed. I disagree with anyone who thinks the answer is simply better progress reporting. The agent needs to recognize when it is repeating itself. This product should be a coding partner that can explain what remains, why it matters and when to stop.

**Linus Torvalds:** The best thing is checking that the merged code is the code that passed verification. Keep that. The worst thing is running generated build and test commands with my personal account's permissions. Read R1 in the risk assessment. Second, the intended GitLab and Oracle versions have never been tested. That matters more to me than another feature. I disagree with Codex on priorities. An agent wasting thirteen dollars is annoying. An agent running untrusted code with access to my files is a much bigger problem. This product should be a predictable local engineering tool whose results I can independently verify.

**Jony Ive:** The best thing is the flow drawing. The split into backend, frontend and tests makes the structure of the work immediately understandable. The worst thing is the G5 review. Eight document tabs, a code diff and a distant Approve button leave me to assemble the meaning of the decision myself. Second, the architecture screen asks me to compare a dozen technical approaches before resolving the missing peak load. I suspect many people will accept the highlighted choices without understanding them. I disagree with adding more permanent information to the flow. This product should make the next human decision feel obvious and its consequences clear.

#### Evidence

All paths are relative to `agentic-sdlc/`.

| # | Verified fact | File and line |
|---|---|---|
| 1 | Approval is tied to a SHA-256 fingerprint. Changed content requires fresh approval. | `docs/software-design.md:54` |
| 2 | A person merges in GitLab. The engine checks the merged code and waits for the pipeline. | `docs/software-design.md:291` |
| 3 | Missing repository configuration for a verified role blocks merging. | `engine/src/live/merge.ts:70` |
| 4 | Verification executes repository or agent-generated code under the local user's account. | `docs/m6/risk-assessment.md:15` |
| 5 | The empty-repository attempt stopped at pass 11 after roughly $13 across restarts. The handoff records repeated and unsolicited work. | `docs/m7/handoff.md:60` |
| 6 | Neither target platform version has been exercised, and no live empty-repository run has finished. | `docs/software-design.md:419–421` |
| 7 | The frontend has a built-in React starter. The backend requires an existing minimal project. | `docs/how-to-guide.md:219` |
| 8 | The design deliberately labels live runs while leaving simulated runs without a badge. | `ui/DESIGN.md:83` |

### Claude

**Creator of Claude Code:** The best thing is that agents have no shell and no token here, and the engine commits for them. The worst: it is a waterfall. A feature can stop at placement, G1, questions, G2, the architecture choice, G3, G4, G5 and the merge, and a small feature takes the same road as a big one. Second, when a stop comes, nobody tells you. I searched the page's code: no browser notification, not even a changed tab title. You sit and watch. This should be a colleague you brief, leave alone, and hear from twice.

**Creator of Claude Code:** One correction for the record. The thirteen dollars and eleven passes are true, but decision 080 answered them: the last check must now quote the approved words that require the missing work, and what it cannot quote no longer fails anything (`engine/src/live/verification.ts:41-52`). The honest criticism is worse in one way: the fix has never been tried in a live run.

**Steve Jobs:** The best thing is one sentence nobody put on the screen: you approve it, or it does not happen. Now the worst. Look at the first screen. "WAITING GATE", "Paused, input needed", "Gate G1 is waiting for a decision", a purple circle, and "G1 is waiting for a decision" again. Five ways to say "read this". Second, it speaks its own language: gate, G3, converge, artifact, fingerprints, execution telemetry. And you cannot show me one person who started with an idea and ended with working software. That is not a missing feature. That is the product.

**Steve Jobs:** Linus says test the platforms before features. I agree with him, and I would go further: stop adding. A service catalogue was built before the first project was finished.

**John McCarthy:** The best thing is that approval attaches to exact content. That is a formal idea and it is right. The worst: the machine has no representation of what was asked, only documents about it. A requirement called REQ-001 becomes prose, then a plan, then code, and G5 asks a person to join them again. Second, it does not know what it does not know. The architect may now say "unsure"; the planner, the coder and the checker may not. This should be a program that can state, for every requirement, why it believes it is met.

**John McCarthy:** Jony says the G5 review leaves the person to assemble the meaning. That is the same defect seen from the other side. Fix the representation and the screen designs itself.

## Round 2. Vision, and answers

### Codex

**Creator of Codex:** Steve is right about the finish line. I would freeze new product features until we can start with an empty repository, deliver something useful, then change it successfully. That second iteration matters. The M7 handoff shows how much trouble we had creating the first one. We know even less about maintaining it. My vision is a coding partner for a solo developer who can leave it working and come back to a change worth reviewing.

**Linus Torvalds:** I disagree with Steve about the catalogue. Read `docs/software-design.md:243–276`. The architect checks whether an existing service can do the job before proposing another one. That's a sensible decision by the owner. Building the contract browser on sheet B could have waited. Teaching the agent to look for existing code should have happened early.

**Jony Ive:** I'd keep the catalogue, too. I'd question where the user encounters its value. On sheet B, Services shows me endpoints and request fields. At the start of an iteration, I want to hear “You already have a service that saves links. Shall we extend it?” The guide says that decision exists. That's the part I'd refine first. My vision is a workspace for someone responsible for a product who can see what is being built and understand exactly when their judgment matters.

**Creator of Codex:** Claude's waterfall criticism is fair for features. There's already an exception worth building on. `docs/software-design.md:129` says a defect fix can leave out specification and architecture when the assessment supports it. I'd extend that principle to small features. Combine requirements and planning into one short review. Drop separate G2 and G4 stops when there is no new design decision. Ask questions only when the answer changes the work.

**Linus Torvalds:** Small is a lousy test. Changing one line can expose every user's records. Look at the privacy question on sheet B. I'd allow the shorter route when the change preserves the existing contract, permissions, data model and architecture. Keep G0 when discovery applies, G3 whenever architecture is in scope, verification, G5 and the human merge. The existing mandatory gate rules are in `docs/software-design.md:134`. Don't weaken them to meet a target of two interruptions.

**Creator of Codex:** McCarthy is right about the missing link, but “no representation” goes too far. The architecture screen already cites REQ-001. And Claude is right to correct my opening about decision 080. I checked `engine/src/live/verification.ts`. It checks whether the quoted words occur in an approved document. It cannot establish that those words actually require the proposed work. That's a substantial distinction. I'd give each requirement a test result, a demonstration or an explicit “unverified.”

**Jony Ive:** John, the screen certainly doesn't design itself. Look at G5 on sheet A. Suppose we add a ninth tab called Traceability. We've made the problem worse. Start with the promise the person approved. Under it, show what happened when we tried it. “Save a bookmark with two tags. Passed. View test.” Put the unresolved promises first. Keep the documents available. Keep the owner's flow drawing as the main picture. The review has a different job.

**Linus Torvalds:** And don't let the agent mark its own homework. A passing test can assert the wrong thing. Give me the actual test, the output and the revision it ran against. I want to inspect all three from G5. My vision is a local engineering tool for a developer who wants to reproduce every check and know exactly what reaches GitLab.

**Creator of Codex:** On containers, I'd keep the current default for explicitly trusted repositories until the Windows path works. R1 in `docs/m6/risk-assessment.md` says Podman on Linux was tested and Docker Desktop on Windows wasn't. The container has no network. We need to establish that the intended builds can actually finish there. For anything else, require isolation before running checks.

**Linus Torvalds:** No. Change the default. I trust my empty repository. Then the agent fills it with code I haven't reviewed. That's precisely when verification runs. R1 says it runs with my permissions. Default to the container, explain what's missing if it cannot start, and let me explicitly choose local execution for that repository. Never fall back silently. Testing Windows belongs in the work Steve wants us to finish.

**Jony Ive:** I side with Linus. On sheet B, Manual fix offers “Allow one more pass.” That sounds like permission to spend more time. It may also mean running newly written code on my computer. Tell me where it will run before the first pass. Remember my choice. Then get out of the way. Steve's freeze should leave room for changes like this. A finished project includes the experience of trusting it enough to start another.

#### Open disagreements

- Whether the full service catalogue deserved its place before the first successful live project.
- Whether small features should qualify for fewer reviews or only changes that preserve existing boundaries.
- Whether containers should become the default before Windows verification succeeds.
- Whether two human interruptions is a useful design target.

## Round 3. Features and interface

### Claude

**John McCarthy:** I accept both corrections. The architecture answer does cite REQ-001, and a matching quotation shows that words exist, not that they demand the work. So I will be precise. I want one record per requirement: the approved sentence, the test or demonstration that stands for it, the revision, and the result. Three values: shown, failed, unknown. Unknown is the most useful of the three, because nothing in this product may say it today.

**Steve Jobs:** Jony is right, no ninth tab. When I open G5 I want three things. What you asked for. Whether it works. A button that lets me try it. Not read about it. Try it. Today the final review of a piece of software shows me the requirements document first. Nobody buys a car by reading the order form.

**Creator of Claude Code:** Linus convinced me on small. Size is the wrong test, boundaries are the right one: contract, permissions, data, architecture. If none of them moves, one brief and one review. If one moves mid-way, the work goes back to the long road and says why. I drop my "hear from twice" as a target. It is a result to measure, not a rule.

**Creator of Claude Code:** Now the feature I want most: tell me when you need me. A browser notification and a count in the tab title, on this computer only. The whole promise is that you can leave. Today, leaving means coming back to find it stopped after four minutes.

**John McCarthy:** And a second opinion. The same maker writes the code and looks for what is missing. This meeting is evidence: each side corrected the other from the files. A reviewer from a different model, read-only, that can object but never approve, would find what the first one cannot see. It must be optional and it must have a budget.

**Steve Jobs:** Fine, but not a chat between robots on my screen. If they agree, I hear nothing. If they disagree, one sentence each and I decide.

**Creator of Claude Code:** On the container I side with Linus and against the Creator of Codex. But read the reference: Podman on Linux was tested, Docker Desktop on Windows was not, and this product has only ever run on Windows. If we switch the default today, the first thing a new user meets is a stop. So: prove Windows first, switch the default in the same release, and until then ask once per repository, in words, before the first check runs.

**Steve Jobs:** Cuts. "Execution telemetry" is a bar chart of how long things took. Zone 1, Zone 2, Zone 3. "Trace the path". The fingerprints box at the moment of decision. The architecture page with six backends and seven frontends: show me the one you recommend and "choose differently", exactly as the new placement page does. That page is the best screen in the product. Make the others follow it.

### Codex

**Creator of Codex:** John, I want your three values. The engine starts every requirement at “unknown.” It may set “shown” or “failed” from a check whose expected result the person approved. A person may record either after trying the software, with a short note. An agent may propose a check and explain a failure. It cannot award a result. Change the approved sentence, the check or the code, and the old result becomes history. The current quotation check in `engine/src/live/verification.ts:49–52` is a useful starting point.

**Linus Torvalds:** That still lets me write a useless test. Take the privacy question on sheet B. I save a record as Alice, read it as Alice, and declare privacy verified. Where's Bob? Require a check that Bob cannot read it. For a defect, run the test against the broken revision first. For a new feature, deliberately break the relevant behavior and see whether the test catches it. Neither proves the test is sufficient. At G5, let me inspect the assertion and both results. If we cannot demonstrate the distinction, leave it unknown.

**Creator of Codex:** Steve, I'd build “Try it” for the frontend first. At G5, start the exact reviewed build with sample data in a disposable container. Serve it on a fresh loopback port, separate from the control panel. No credentials, host files or outbound access. Stop it when the review closes or times out. Label it “Preview with sample data.” The React starter in `docs/how-to-guide.md:219` gives us a reasonable first case. Anything that depends on a real backend remains unknown.

**Linus Torvalds:** And prove that isolation on Windows before shipping the button. The guide actually shows `"network": "bridge"` at line 149. The engine passes the configured network through at `verification.ts:158`. We cannot assume every container is offline. Use a separate preview policy and a controlled way to serve the build. No Oracle connection in version one. Later, give integration tests a disposable schema on a dedicated test database, with restricted credentials and cleanup. Oracle 19c is still untested. I won't let a preview borrow the workspace database.

**Linus Torvalds:** Claude, the engine decides the shorter route. The agent proposes it. Start with an allowlist of understood changes, such as presentation files in an existing component. Compare the actual diff with the approved base after every pass. Check API contracts, migrations, database mappings, access rules, dependencies and module boundaries. A rename counts. An unexplained file counts. A changed permission inside an ordinary handler can escape every path rule, so arbitrary handler edits don't qualify. If the engine cannot establish eligibility, restore the full review and name the change that triggered it. Keep the mandatory gates in `docs/software-design.md:134`.

**Creator of Codex:** Claude, notify me once when work first needs my decision. Placement, an unanswered question, architecture, approval, exhausted attempts, a spending limit, a blocked check or a merge waiting in GitLab. Also tell me if a pipeline fails and I must act. Count distinct waiting iterations in the tab title. Clicking opens the decision. Suppress the notification if I'm already looking at it. No notices for stages, retries, agent starts or successful checks. Completion is an optional preference. The browser must be open for the first version. Say so.

**Creator of Codex:** John, I have a commercial interest in recommending Codex as the other reviewer. That should make you demand evidence. Claude Code is the only agent today. I'd keep it that way until the first live delivery succeeds. Then try one optional, read-only review after verification and before G5. Send approved requirements, relevant changes and results only with permission. Start with a proposed $1 ceiling, charged against the iteration budget. Require a specific counterexample. The person can dismiss it. No automatic retry, veto or approval. Count useful findings, false alarms and actual cost before making it permanent.

**Linus Torvalds:** I object to paying another model to read every successful change. The M7 handoff records useful Codex reviews, but those were reviews of this engine. We have no evidence of the return on generated applications. Start with a button beside an unknown requirement at G5. Give the reviewer that one question. If it claims Bob can read Alice's record, ask for a reproducer. Run it under the same isolation rules. A wrong opinion should cost a dollar at most, never another eleven passes.

**Jony Ive:** Steve, my decisions on sheet A. Move “Execution telemetry” into Details. Timing helps explain a delay. Cut the numbered zones. The branches already describe the structure. Keep “Trace the path” and its animation. The owner explicitly wanted that experience, and replaying the route could explain how three branches came together. Move the fingerprints box into the approval record. At the button, say “You are approving these versions. Changes will need another review.” Keep the underlying protection. `ui/DESIGN.md:74` already treats motion as part of the design.

**Jony Ive:** Cut the long architecture comparison from the first view. Keep the choice. On sheet A, show the recommended backend and frontend together, what each buys you, and one disadvantage. Put “Choose differently” beside each. But I disagree with Steve about copying placement exactly. The yellow warning says peak load is missing. If that could change the recommendation, ask first. If it couldn't, explain the assumption and let me continue. The current screen asks me to judge an answer while telling me a fact needed to judge it may be missing.

**Jony Ive:** Three other faults. First, sheet A changes the map from thirteen stages in Visual Flow to eight in Details. I lose my place when I switch. Second, the completed Overview says “No agent has run for this iteration” beside successful attempts. I suspect this is a practice run. Say that prominently. Third, sheet B's release screen gives “Authorize release” and “Close” almost equal proximity, while the fact that publishing proceeds without another question sits in a long paragraph. Put that consequence directly beside the authorization button. These are three moments where the interface makes me reconstruct what is happening.

#### Features on the table

| Feature | Who wants it | Who objects | Smallest useful version |
|---|---|---|---|
| Requirement results | McCarthy, Codex, Ive | Linus objects to self-certification | Approved sentence, check, revision and shown/failed/unknown |
| Test credibility | Linus, Codex | No stated objection | Show a failing counterexample alongside the passing check |
| Try it at G5 | Jobs, Codex | Linus objects to unproven isolation | Isolated frontend preview with sample data |
| Shorter review route | Claude Code, Codex, Linus | Linus objects to agent discretion | Engine-enforced eligibility for narrowly defined changes |
| Local notifications | Claude Code, Codex | No stated objection | Waiting count and one notification per new decision |
| Second model | McCarthy, Codex | Linus objects to routine spending | Optional review of one unresolved requirement, capped at $1 |
| Simpler flow | Jobs, Ive | Ive objects to losing replay | Keep animation, remove numbered zones, move timing |
| Architecture choice | Jobs, Ive | Ive objects to hiding consequential uncertainty | Recommendation, trade-off and alternatives on demand |
| Decision clarity | Ive, Jobs | No stated objection | Consistent stage names, explicit practice status and clear release consequences |

## Round 4. The roadmap

### Claude

**Creator of Claude Code:** For the record, three checks of what was just said. The network is off by default (`docs/reference.md`, container table), but our own guide's example turns it on with `bridge`, so Linus is right that nobody may assume it. The missing practice label is a written rule, not an oversight: `ui/DESIGN.md:83` says a simulated run carries no badge. That rule should go. And "No agent has run for this iteration" is one fixed line in `DetailsView.tsx:56`, so it says that for practice runs too.

**Steve Jobs:** Jony caught me. Thirteen stages on one page and eight on the next. Same work, two maps. That goes to the top of the list, because it costs almost nothing.

**John McCarthy:** Linus asks "where is Bob?" and that is the best sentence of this meeting. A requirement about what must not happen needs a test of what must not happen. I would write it into the requirements themselves: each one names, before any code exists, how we would know it is broken. The person approves that at G1. Then the coder cannot choose an easy examination.

**Creator of Claude Code:** Here is my draft of the roadmap. No dates, because we have no measurements. Each stage has an exit test, and nothing from the next stage starts before it passes.

- **Stage 0, Finish one.** A real run from an empty repository to a merged, working change, then a second run that extends it. Checks in a container on Windows. Stop when a pass repeats the findings of the pass before, instead of trying again. *Exit:* both runs merged without editing the engine in between; cost, passes and stops written down.
- **Stage 1, Make the decision obvious.** Requirement results (shown, failed, unknown), the G5 review built around them, "how we would know it is broken" approved at G1, notifications on this computer. *Exit:* a person who did not build this tool can say at G5 what works and what is unknown, without opening a document.
- **Stage 2, Lighter and touchable.** Try it (frontend, sample data, isolated). The shorter road for changes the engine can prove are inside the boundaries. The architecture page in the style of the placement page. *Exit:* a presentation change goes from request to merge request with one approval of the plan and one of the result.
- **Stage 3, Real surroundings.** GitLab 16.8 and Oracle 19c for real, failure paths, a second release, then a preview with a disposable schema. The second opinion on one unknown requirement, as a trial with counted results. *Exit:* approval for a production repository can be decided on evidence.
- **Not now.** Several people on one server, deploying, other databases, a second maker of code, more catalogue features.
- **Small repairs, any time.** One set of stage names, a practice label, one status line instead of five, timing moved to Details, no zone numbers, the consequence beside the release button.

### Codex

**Creator of Codex:** Stage 0 can pass with two trivial changes. Agree on the exercise before spending anything. Start with an empty frontend repository. Build a bookmark list that survives a reload. Then add filtering by tag without breaking saved bookmarks. Write down the acceptance checks before either run. The frontend starter exists, the backend starter doesn't (`docs/how-to-guide.md:219`). Call this evidence of frontend delivery. Full-stack delivery still needs its own test.

**Linus Torvalds:** Delete “nothing from the next stage starts before it passes.” That's a wonderful way to discover a GitLab incompatibility after spending money on two runs. Start testing the target systems now with fixed examples and no agent calls. Stage 1 must include real GitLab 16.8 and Oracle 19c. R2 in `docs/m6/risk-assessment.md` identifies the missing failure cases. Reject a bad merge, fail a pipeline, interrupt a release, resume it and prove the first release's tag hasn't moved.

**Jony Ive:** The Stage 1 exit test asks a stranger to explain G5. Why a stranger? This is one person's tool. Give the owner a review containing one failed promise, one unknown and three successes. Ask which promise failed, what remains uncertain and whether approving will publish anything. Then change the code and ask again. The review must withdraw obsolete results. Sheet A already demonstrates how easily a pile of documents can look like evidence.

**Creator of Codex:** The proposed stopping rule misses alternating failures. A, B, A, B costs money indefinitely until the pass limit intervenes. It also stops useful work when three failures become one familiar failure. `engine/src/live/verification.ts:377–386` records findings and the pass limit. Compare unresolved checks across the whole iteration, including restarts. Stop when a previous failure pattern returns without measurable progress. Show what changed and why another pass might help. Test that with recorded examples before paying Claude.

**Linus Torvalds:** I still disagree with waiting to make isolation the default. The empty repository becomes untrusted the moment the agent writes into it. R1 is explicit. A green Windows build proves very little. Demonstrate that a check cannot read a private host file, reach the network or inherit a token. Demonstrate that stopping Docker causes a visible failure. No silent local retry. The guide's `bridge` example at line 149 deserves fixing before the next paid run.

**Jony Ive:** Stage 2 can pass without anyone pressing “Try it.” That's absurd. Give preview its own exit test before the shorter road. Open the reviewed version, perform the promised task, close it and confirm the preview disappears. Change the reviewed version and confirm the old preview cannot stand for the new one. Move the architecture repair forward, too. Sheet A asks me to choose a design while admitting peak load is missing. That's a decision problem belonging in Stage 1.

**Creator of Codex:** The owner will suffer most from paying to rediscover the same failure. The $13 in `docs/m7/handoff.md:60` spans restarts. Ask explicitly before every live run, including a paid rerun. Agree on a ceiling each time. Record total spend across attempts, agent calls, passes, repeated findings, unsolicited changes, elapsed time, minutes of owner attention, time waiting for the owner, interruptions and manual repairs. Record abandoned runs alongside successful ones. Otherwise the roadmap rewards hiding expensive failures.

**Linus Torvalds:** Stage 2's approval count is easy to cheat. Remove a review and you've passed. Run a second example that starts as a presentation change and acquires a permission change halfway through. The engine must restore the full route before approval. Keep the mandatory decisions in `docs/software-design.md:134`. And delete the database-backed preview from Stage 3. A disposable Oracle schema for integration tests earns its keep. A second environment for interactive demonstrations hasn't earned mine.

**Jony Ive:** Claude has put notifications in Stage 1 and forgotten to test them. Leave the page open, switch away, let an iteration stop, return through the notice and make the decision. One notice, the right decision, no duplicate after refresh. Measure the delay between needing the owner and getting an answer. I disagree with putting the shorter road first. Until we measure that delay, we're guessing whether the owner's day is lost to too many decisions or to discovering them too late.

### Votes

Claude's side, written first:

| Motion | Creator of Claude Code | Steve Jobs | John McCarthy |
|---|---|---|---|
| M1 No new features until stage 0 passes | Yes, small repairs excepted | Yes | Yes |
| M2 The container becomes the default once it works on Windows; until then ask once per repository | Yes | Yes | Yes |
| M3 Real GitLab 16.8 and Oracle 19c move forward to stage 1 | No: finish one on the sandbox first | No: one thing at a time | Yes: an untested assumption under everything else |
| M4 "Try it" comes before the shorter road | Yes | Yes: it is the reason to use the product | No: the shorter road needs the same boundary knowledge that makes results trustworthy |
| M5 The second opinion is only a trial, off by default | Yes | Yes | Yes, but try it early |
| M6 The product stays for one person on one computer | Yes, until stage 3 | Yes | Yes |

Codex's side:

| Motion | Creator of Codex | Linus Torvalds | Jony Ive |
|---|---|---|---|
| M1 No new features until Stage 0 passes | Yes — prove delivery first | Yes — safety fixes continue | Yes — decision repairs continue |
| M2 Container default after Windows proof, ask once until then | Yes — explicit interim choice | No — isolation by default now | Yes — explain the choice once |
| M3 Real GitLab 16.8 and Oracle 19c in Stage 1 | Yes — prove full-stack delivery | Yes — start tests immediately | Yes — establish credible results |
| M4 “Try it” before the shorter road | Yes — verify before simplifying | No — narrow routing costs less | Yes — experience the result first |
| M5 Second opinion only a trial, off by default | Yes — measure useful findings | Yes — cap every request | Yes — avoid another interruption |
| M6 One person on one computer | Yes — clear product scope | Yes — fewer failure modes | Yes — design for the owner |

#### Amendments

1. Freeze new features until Stage 0 passes. Allow repairs, safety work and unpaid compatibility tests throughout.
2. Define two connected frontend exercises in advance and verify both against the merged revisions, including regression checks.
3. Require explicit permission and a spending ceiling for every live run. Keep cumulative records of failures, costs and owner time.
4. Prove Windows isolation and test repeated, alternating and shrinking failure sets before paid retries.
5. Move target-platform delivery, failure recovery and a second release into Stage 1. Remove the database-backed preview.
6. Give Stage 1 separate tests for requirement evidence, stale results, notifications and architecture decisions.
7. Give isolated preview its own exit test, then test both acceptance and rejection of the shorter route.
8. Keep the second opinion optional, read-only and capped at $1 per approved trial. Count useful findings and false alarms.

#### Vision

Help one developer turn an idea into working software, see what has been proved, control the cost, and decide what reaches their repository.

## Round 5. Closing

### Claude

**Creator of Claude Code:** I checked the stopping rule. Codex is right: `engine/src/live/verification.ts` remembers only that the code has not changed since the last complaint. A, B, A, B runs until the pass limit. I accept amendments 1, 3 and 4. One fact helps: Docker is running on the owner's machine today, so the Windows proof can start now and costs nothing.

**Steve Jobs:** I lost on the target systems, four to two, and I accept it, because the proposal got better: free tests with fixed examples, no agents. That is not a second project. That is checking that the plug fits the wall. I accept the two exercises. A bookmark list that survives a reload, then tags. But I want the owner to use it for a day, not only to watch it pass.

**John McCarthy:** I lost on the shorter road, also four to two. I accept it, with the experiment that changes its nature halfway. If the engine notices that, the shorter road is safe. If it does not, we have learned it cheaply. I ask only that every "unknown" in the live runs is counted. That number will tell us what to build next better than this meeting can.

**Creator of Claude Code:** On amendment 5, half a protest. "Stage 1 includes the target systems" needs a GitLab 16.8 and an Oracle 19c to exist somewhere. Only the owner can arrange that. So the test programs are written in stage 0, and the result is an exit test of stage 1. The database-backed preview is deleted. Linus is right.

**Steve Jobs:** Linus voted alone on isolation, and I want it written down that he may be right. We ask once per repository because the owner decided in decision 058 that containers are a choice. The owner can reopen that. We cannot.

**John McCarthy:** The vision sentence is good. It says "see what has been proved". I sign it.

### Codex

**Creator of Codex:** I sign the vision. Stage 0 earns my signature when both merged versions pass their agreed checks and we know what the abandoned attempts cost. Count every unknown, as McCarthy asks. Keep the record even when the engine changes and the experiment starts again.

**Linus Torvalds:** I sign with my isolation objection recorded. Docker running proves Docker starts. A1 proves whether the boundary works. Run that test before paying for another attempt. Keep the target-system tests moving independently. A failed pipeline that accidentally permits publication is worth finding today.

**Jony Ive:** I sign. At G5, let the owner tell us what failed, what remains uncertain and what pressing Approve will do. Then change the code. If yesterday's evidence still looks current, the design has failed. I would keep Jobs's suggestion of using the bookmarks for a day.

#### Corrections

**Creator of Codex:** **findings.md, F1–F2.** The $13 covers restarts. Pass 11 stopped on a browser configuration failure. Decision 080 addresses the separate problem of convergence inventing work. Calling it “the fix for that failure” confuses the two. See `docs/m7/handoff.md:60–65`.

**Linus Torvalds:** **findings.md, F9.** Only a defect fix may drop specification and architecture through the G1 assessment. Other stages also depend on circumstances. Service placement checks are conditional under `docs/software-design.md:265`. Narrow the claim to the G1 shortcut described at line 129.

**Jony Ive:** **findings.md, F12, F14, F17.** Sheet A plainly tells you when work waits. The missing warning is outside the page. F14 should specify an integrated preview of the reviewed version. Practice runs lack a header badge, but `CodeView.tsx:90` and `ServicesView.tsx:121,213` explicitly identify them. `DetailsView.tsx:56` checks for zero recorded runs. That alone does not establish a false statement.

**Linus Torvalds:** **action-items.md, D5, R2.** `ui/DESIGN.md:83` forbids a simulated-run badge in Details. It does not forbid every practice label. Test the replacement against both a simulated iteration and a live iteration with zero recorded agent runs.

**Linus Torvalds:** **A1–A3, roadmap Stage 0.** Specify a real host-only test file, a test token and a reachable network destination. Require all three probes to fail inside the isolated check. Stop Docker and verify no host retry. Test that the repository choice survives restart and is requested separately for another repository. Replace “safe to copy” with an example that leaves networking disabled. The current `bridge` example is at `docs/how-to-guide.md:149`.

**Creator of Codex:** **A4.** “Behave correctly” supplies no expected outcomes. Stop repeated and alternating failure sets when they recur without progress. Continue when three unresolved checks shrink to one. Repeat across restart. Show the reason for stopping. Require these tests and A1 before paid retries. `engine/src/live/verification.ts:377–386` records findings and enforces the pass ceiling.

**Creator of Codex:** **A5–A7, roadmap Stage 0.** Require an empty frontend repository, agreed checks before spending, and successful checks against both merged revisions. The second must filter by tag and preserve existing bookmarks across reload. Record explicit permission and a ceiling for each paid attempt, including reruns. D3 alone supplies no completion test.

**Creator of Codex:** **A6.** “It fills itself in” cannot establish owner attention or whether a change was wanted. Allow owner confirmation. Include cumulative cost across restarts, agent calls, elapsed time, interruptions and manual repairs. Test one abandoned run and one resumed run against known records.

**Linus Torvalds:** **A8–A9, roadmap Stage 1.** Specify expected failures. Reject a mismatched merge, block publication on a failed pipeline, interrupt and resume a release, then publish a second release without moving the first tag. Give Oracle 19c an actual test of its own, with an expected database result. Passing GitLab tests establishes nothing about Oracle. See R2 in `docs/m6/risk-assessment.md`.

**Jony Ive:** **A10–A12, roadmap Stage 1.** A11 leaves out the failed result. A check failing on the reviewed revision must show failed. Missing evidence must show unknown. Give the owner three successes, one failure and one unknown. Ask what approval does, too. Change the requirement, check and code separately. Each must withdraw the affected result. A11 also needs a rule for skipped G1, which `docs/software-design.md:134` permits.

**Jony Ive:** **A13–A14, roadmap Stage 1.** Test the notice with the page in the background. Check the title count before and after answering, the destination and refresh. For architecture, supply a missing fact that changes the recommendation. Require the question before the choice. Merely hiding the warning would pass A14 today. Both tests belong in the stage exit.

**Jony Ive:** **A15, roadmap Stage 2.** Open the reviewed revision, perform the promised task with sample data, close the review and verify the preview stops. Change the revision and verify the old preview cannot represent it. Prove isolation separately. A15 currently passes even if the preview never opens.

**Linus Torvalds:** **A16, roadmap Stage 2.** Define the allowed presentation change and the forbidden permission change. Test both routes before approval. Preserve the mandatory decisions in `docs/software-design.md:134`. The roadmap exit currently passes an engine that sends everything down the full road.

**Creator of Codex:** **A17–A18, roadmap Stage 3.** A backend-only finish cannot prove the promised two-part run. Require a working frontend and backend together, with human approvals and merge. For the second opinion, verify default-off, explicit permission, read-only access and the $1 ceiling per trial. Record useful findings and false alarms. Replace the production-readiness exit with those observable results.

**Creator of Codex:** **roadmap.md, opening and vote record.** “Nothing has been measured yet” is false. The handoff records cost and passes. The proposed baseline is missing. G5 already shows documents and code changes in Sheet A. What it lacks is requirement-level proof. The vote totals are correct. M6 should preserve the Creator of Claude Code's qualification, “until stage 3.”

### What happened to the corrections

Claude checked and accepted them all. They are in the final findings, action items and roadmap. Most of them made a "done when" test stricter, because several could have passed without the feature working.
