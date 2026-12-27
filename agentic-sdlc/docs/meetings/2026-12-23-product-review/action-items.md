# Action items

From the product review of 23 December 2026. The numbers F1 to F21 are in the [findings](findings.md). Nothing here has been started. How each item would be built is in the [implementation plan](../../plans/2026-12-24-product-roadmap.md), which is on hold.

## For you to decide

| # | Decision | What the meeting recommends |
|---|---|---|
| D1 | Stop adding features until stage 0 is done | Yes, 6 to 0. Repairs, safety work and free tests go on |
| D2 | Checks in a container by default. This would replace decision 058 | Yes, 5 to 1, once Windows is proven. Until then, ask once per repository. The one vote against wants it now |
| D3 | Paid runs: permission and a spending ceiling each time | Always, also for a repeat |
| D4 | A place to test GitLab 16.8 and Oracle 19c | Needed for stage 1. Only you can arrange it |
| D5 | A label on practice runs. The present design rule forbids one in Details | Yes |

## Work

"Free" means no paid agent runs. An action is done when its last column is true.

| # | Action | Finding | Stage | Free | Done when |
|---|---|---|---|---|---|
| A1 | Prove the container on Windows, before the next paid run | F4 | 0 | yes | A check in the container fails to read a test file on this computer, to reach an address that works outside, and to find a test token. With Docker stopped, the work stops and nothing runs outside |
| A2 | Ask once per repository where checks run, before the first one | F4 | 0 | yes | No check runs on this computer without that answer. The answer survives a restart, and another repository is asked separately |
| A3 | Take `bridge` out of the main example in the guide, and explain it separately | F5 | 0 | yes | The main example leaves the network off |
| A4 | Stop when an old failure comes back without progress. Before the next paid run | F3 | 0 | yes | With recorded examples: the same failures twice stop, A-B-A-B stops, three failures that shrink to one go on. The same after a restart. The page says why it stopped |
| A5 | Write down the two exercises and their checks. First a bookmark list, from an empty frontend repository, that survives a reload. Then filtering by tag, with the saved bookmarks kept | F1 | 0 | yes | You agreed to the checks before any money is spent |
| A6 | A record for every live run, also for abandoned ones: total cost over restarts, agent runs, passes, repeated failures, time, waiting, interruptions, repairs by hand, unknowns. You add your own minutes and whether a change was wanted | F1 | 0 | yes | The records of one abandoned and one resumed practice run match what really happened |
| A7 | Run the two exercises for real, each with your permission and a ceiling. Then use the result for a day | F1, F2 | 0 | **no** | Both are merged and both merged versions pass the agreed checks. The engine was not changed in between |
| A8 | Write the tests for the target systems, with fixed examples and no agents | F6 | 0 | yes | They pass against stand-ins, and each one fails when the stand-in misbehaves |
| A9 | Run them on the real GitLab 16.8 and Oracle 19c | F6 | 1 | yes, needs D4 | GitLab: a wrong merge is refused, a failed pipeline blocks publishing, an interrupted release goes on, and a second release leaves the first tag alone. Oracle: the migrations run and a query gives the expected rows |
| A10 | A result for every requirement: shown, failed or unknown, with the check and the version of the code. Only the engine or a person sets it | F7 | 1 | yes | Changing the sentence, the check or the code, one at a time, makes the affected result history |
| A11 | Each requirement says how one would notice that it is broken. Approved at G1. If G1 is skipped, the result can only be unknown or set by a person | F8 | 1 | yes | A failing check gives failed, missing proof gives unknown. Shown needs a check that also failed on broken code |
| A12 | Build the G5 review around these results, failed and unknown first | F13 | 1 | yes | With three shown, one failed and one unknown, you can name the last two and say what **Approve** will do, without opening a document |
| A13 | One browser notification for each new decision, and a count in the tab title | F12 | 1 | yes | With the page in the background: one notice, it opens the right decision, no second one after a refresh, and the count goes down after your answer |
| A14 | Architecture page: one recommendation, one drawback, **Choose differently**. A missing fact that could change the recommendation is asked first | F15 | 1 | yes | In a test where the fact changes the recommendation, the question comes before the choice |
| A15 | Try it: open the reviewed frontend with sample data, in isolation | F14 | 2 | yes | You can do the promised task in it. It stops when the review closes. After a change to the code the old preview is refused. It passes the tests of A1 |
| A16 | A shorter road for changes that the engine can prove are harmless. G3 when architecture is touched, G5 and the merge always stay | F9 | 2 | **no** | A change to the look of an existing page takes the short road. One that also changes a permission halfway is sent back before approval, with the reason |
| A17 | A starter for the backend, then a live run with both parts | F10 | 3 | **no** | Frontend and backend work together after a person approved and merged them, with no repairs by hand |
| A18 | A second opinion from another model on one unknown requirement | F11 | 3 | **no** | It is off by default, asks before each use, can only read, and stops at $1. Useful findings and false alarms are counted, and you decide if it stays |

## Small repairs, any time

| # | Repair | Finding |
|---|---|---|
| R1 | The same stage names and number in Visual Flow and Details | F16 |
| R2 | A label on practice runs, and a clearer sentence than "No agent has run" for them (needs D5). A live run without agents yet keeps the present one | F17 |
| R3 | One line for "this needs you" | F18 |
| R4 | On the release page, put "This publishes without asking again" at the button | F19 |
| R5 | Move the timing chart to Details, remove the zone numbers. **Trace the path** and its animation stay | F20 |
| R6 | Move the fingerprints to the approval record. At the button, say that changes will need another review | F20 |
| R7 | Replace internal words on the page with plain ones | F21 |
