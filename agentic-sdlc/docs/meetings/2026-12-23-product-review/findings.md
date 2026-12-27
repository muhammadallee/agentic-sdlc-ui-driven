# What the review found

From the product review of 23 December 2026. The [transcript](transcript.md) has the arguments, and the [roadmap](roadmap.md) says what comes when.

**Weight:** *high* = stops the product from keeping its promise, or is a safety risk. *Medium* = costs time or trust. *Low* = quick repair.

"Checked" means that one of the two AIs looked it up in the code, the documents or the screenshots. "Opinion" means a judgement.

## What is good and should stay

- An approval belongs to exact content. If the content changes, it no longer counts.
- Agents have no shell and no token. The engine writes to git, and a person merges.
- The merged code is compared with the code that was checked.
- The flow drawing shows at a glance how the work splits and joins.
- The architect looks for an existing service before proposing a new one.
- The "Where this belongs" page: one answer, one button, the reasons below. It is the model for the other decisions.

## Product and engine

| # | Finding | Weight | Basis |
|---|---|---|---|
| F1 | No live run from an empty repository has ever finished. The one attempt cost about $13 across restarts and stopped at pass 11, on a browser that the check had not installed | high | Checked: `docs/m7/handoff.md` |
| F2 | In the same run, the last check kept adding work nobody asked for. That has a fix (decision 080), but it was never tried live | high | Checked: `docs/m7/handoff.md` |
| F3 | The engine cannot see that it is going round in circles. It notices only that the code did not change, not that an old failure came back | high | Checked: `engine/src/live/verification.ts` |
| F4 | Checks run new code with your own rights on your computer, unless a container is set up. It is optional, and Docker on Windows is untested | high | Checked: `docs/m6/risk-assessment.md`, R1 |
| F5 | The network in a container is off by default, but the example in the how-to guide turns it on without explaining it | medium | Checked: `docs/how-to-guide.md`, `docs/reference.md` |
| F6 | Never tried on the target systems, GitLab 16.8 and Oracle 19c. Failed merges, failed pipelines and a second release are also untried on a real GitLab | high | Checked: `docs/software-design.md`, section 19; R2 |
| F7 | No link from a requirement to the proof that it works. The last check shows that quoted words exist, not that they require the work | high | Checked: `engine/src/live/verification.ts` |
| F8 | A test can pass and prove nothing. Nobody says beforehand how one would notice that a requirement is broken | medium | Opinion |
| F9 | A small feature takes the same road as a big one. Only a bug fix may leave out the specification and architecture stages at G1 | medium | Checked: `docs/software-design.md`, section 4 |
| F10 | There is a starter for the frontend but none for the backend | medium | Checked: `docs/how-to-guide.md` |
| F11 | The same model writes the code and looks for what is missing | low | Checked. Whether another model helps here is not known |

## Interface

| # | Finding | Weight | Basis |
|---|---|---|---|
| F12 | If you are looking at another window, nothing tells you that the work waits for you: no notification, no count in the tab title | high | Checked: nothing found in `ui/src` |
| F13 | The final review (G5) opens on the requirements, with eight documents in tabs and the code changes. It does not say for each requirement whether it works | high | Checked: screenshot |
| F14 | The tool has no way to open the reviewed version and try it before you approve | medium | Checked |
| F15 | The architecture page asks you to compare a long list of options, and says at the same time that a fact is missing | medium | Checked: screenshot |
| F16 | The same work has 13 stages in Visual Flow and 8 in Details | low | Checked: screenshots |
| F17 | A practice run has no label at the top of its page, by a written rule. Only the Code and Services pages say it. Details shows "No agent has run" beside attempts that succeeded, which is true but confusing | medium | Checked: `ui/DESIGN.md`, `DetailsView.tsx`, `CodeView.tsx` |
| F18 | The first screen says up to five times that the work waits for you | low | Checked: screenshot |
| F19 | On the release page, "publishes without asking again" is in a long paragraph, not at the button | medium | Checked: screenshot |
| F20 | "Execution telemetry", the zone numbers and the fingerprints box take attention at the wrong moment | low | Opinion |
| F21 | Internal words on the page: gate, converge, telemetry, fingerprints | low | Opinion |
