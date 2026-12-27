# Vision and roadmap

From the product review of 23 December 2026, a role play by Claude and Codex. **This is a proposal. It holds once you accept it.**

## Vision

> Help one developer turn an idea into working software, see what has been proved, control the cost, and decide what reaches their repository.

All six agreed on this sentence. In short: **finish first, prove second, polish third.** The product is good at asking for approval. It is not yet good at finishing, and it does not show what you are approving.

## Roadmap

There are no dates, because there is no finished run to measure by. New features of a stage wait for the stage before. Repairs, safety work and free tests do not wait.

| Stage | What you get | It is done when |
|---|---|---|
| **0. Finish one** | Two real runs: a bookmark list from an empty repository, then filtering by tag. Checks in a container on Windows. A stop when the work goes in circles | Both are merged and pass checks you agreed to before. The engine was not changed in between, and all costs are written down, also those of abandoned runs |
| **1. See what you approve** | A result for every requirement, a final review built on it, a notice when you are needed, a simpler architecture choice. Tests on GitLab 16.8 and Oracle 19c | In a review with one failed and one unknown promise you can name both and say what **Approve** will do. A change removes old results. The notice and the architecture question pass their tests. Both target systems pass theirs |
| **2. Try it, then go faster** | A preview of the frontend before you approve. After that, a shorter road for harmless changes | You did the promised task in the preview, and it shows only the reviewed version. A harmless change took the short road, and one that stopped being harmless was sent back |
| **3. Whole systems** | A frontend and a backend from one iteration. A trial of a second opinion from another model | Both parts work together after a merge. The useful findings and false alarms of the trial are counted |

**Not now:** several people on one server, deploying, other databases, other agents that write code, a preview with a database, more features for the service catalogue.

## New features, in order

1. Requirement results: shown, failed or unknown
2. Notifications on this computer
3. Try it
4. The shorter road
5. Second opinion, as a trial

## Votes

| Motion | Result | Against, or conditions |
|---|---|---|
| No new features until stage 0 is done | 6 to 0 | |
| Container by default once Windows is proven; until then ask once per repository | 5 to 1 | Torvalds: now |
| GitLab 16.8 and Oracle 19c move forward to stage 1 | 4 to 2 | Creator of Claude Code, Jobs: finish one first |
| "Try it" before the shorter road | 4 to 2 | McCarthy, Torvalds |
| The second opinion is only a trial, off by default | 6 to 0 | |
| One person on one computer | 6 to 0 | Creator of Claude Code: until stage 3 |

## What this rests on

Two AIs read the code, the documents and screenshots with test data. No user was asked, and nothing was run live. The votes show where the arguments pointed; they are not six independent people. The real runs in stage 0 will tell more than this meeting.

The [action items](action-items.md) list the decisions for you and the work.
