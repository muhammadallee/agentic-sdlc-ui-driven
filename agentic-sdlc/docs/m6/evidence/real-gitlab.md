# One feature and one release on a real GitLab

18 December 2026. Run on gitlab.com (a newer GitLab than the self-hosted Free 16.x you are aiming at) in a sandbox subgroup, `agentic-sandbox`, of the group the sandbox token owns. Two private projects were made by the product's own provisioning code: `agentic-sdlc` (orchestration) and `sandbox-web` (frontend). A script played the person: it approved gates, answered questions and merged merge requests through the REST API. Nobody used the UI for this run. Claude was `haiku`, capped per call.

Nothing in the group other than `agentic-sandbox` was touched.

## What happened

| Step | Result |
|---|---|
| Token | Active, scopes `api`, `read_repository`, `write_repository`. The account is Owner of the sandbox group |
| Provisioning | Subgroup and both projects created. Private, `main` is the default branch, `main` and `master` are protected. **GitLab itself refused** a direct push to `main`, a direct push to `master` and a force push. A second preview found nothing to do (every item "reuse", no steps) |
| CI | A one-job pipeline (`test`, `node:22-bookworm-slim`) was added to both projects by an ordinary merge request. The shared runners ran it |
| Feature "Link formatter" | Requirements → planning → implementation → verification → G5 in one implementation pass, then merge request !2 in the frontend project only. Its pipeline passed, the script merged it, the engine saw the merged commit. Iteration `COMPLETED` |
| What reached `main` | `src/format-link.ts`, plus `CLAUDE.md` and `AGENTS.md` (added by the engine through the same merge request) |
| Release `R-0001`, version `1.0.0.0` | Proposed as `1.0.0.0`. Authorized by the owner. Release documents merge request !2 in the orchestration project, merged after its pipeline passed. Tags created with no further click. Published about 2.5 minutes after authorization |
| Result in GitLab | Annotated tag `v1.0.0.0` and a GitLab Release in **both** projects, at the verified commits (`ea84bb78` and `b75798a2`). Package `agentic-release@1.0.0.0` in the orchestration project with `release-notes.docx`, `transition-plan.docx` and `release-manifest.json`. The SHA-256 of both documents, downloaded back, matches the manifest |

Spending on `haiku`: about $0.45 across four attempts at the iteration (three of them stopped by the bugs below), $0.10 for the one that finished.

## What the real run found

The GitLab API itself behaved as the in-memory stand-in does: protection shapes, merge request creation, merge detection that needs the verified commit, pipeline lookup by SHA, annotated tags, releases and package upload all worked first time. Every problem was in the engine, not in a difference of the API.

| # | Found | Cause | Fixed by |
|---|---|---|---|
| 1 | The run **hung for 35 minutes** at the first clone | Discovery and implementation cloned the HTTPS remote without the stored credentials, so git asked Windows Git Credential Manager, which opened a window and waited | Both now get the credentials. Git Credential Manager is told never to prompt. Tests clone only if the credentials are applied (`context-delivery.test.ts`, `brownfield-flow.test.ts`) |
| 2 | Three implementation passes were spent on a finding no agent could act on | The convergence reviewer saw the whole checkout and blamed the iteration for a CI file that was already in the repository | It is now told which files this iteration changed and that every other file was already there (`verification.test.ts`) |
| 3 | The same again, for `CLAUDE.md` and `AGENTS.md` | The reviewer reported the files the engine adds itself as unrequested | They are left out of that list and the reviewer is told never to report them |
| 4 | **Release tags were not protected**, though plan §7.3 step 6 asks for protected tags | Nothing in the code ever protected them | The `v*` pattern is protected for Maintainers (or narrowed to that) just before the first tag in each repository. Checked against the real API: reads back `[40]`, narrowing works (`release-execute.test.ts`, `gitlab-release-client.test.ts`). The tags of `R-0001` were created before this fix; the pattern was protected afterwards |
| 5 | After the merge the iteration blocked once more: "merged, but the pipeline for … is running" | The merge commit starts a pipeline on `main` and the engine requires it to be green | Works as designed. One more press of Unblock after the pipeline ends. Not changed. Worth automating |

Also seen, and correct: the release preview listed four commits as "not part of any selected iteration". They were the CI file and its merge commit, added by hand to each project. The release did not go ahead until they were accepted by name.

## What this does not show

- It was a script, not the UI, and one person. Nothing here exercised the separate release token: the one token pasted for this run was stored as both (AUTO-ADR-060).
- No backend repository, so "three repositories tagged" and "the backend stays untagged" are still the stand-in's.
- No failure path: a red pipeline, a failure after the first tag, a conflicting tag and a lost reply were not forced on the real service.
- A second release, to see that the next baseline is read from GitLab, was not run.
- gitlab.com is not your self-hosted version, and shared runners may not exist there.

## Fixing by hand in GitLab (added later the same day)

Checked on the real sandbox with a throwaway branch (`feature-agentic/i-9001`) that the script made and removed afterwards:

| Step | Result |
|---|---|
| Branch only in Mission Control's copy | Reported as `unpublished` |
| Publish | The branch appeared on GitLab at the same commit. `main` was not touched |
| A person commits in GitLab (made through the commits API, which is what the web editor does) | Reported as `remote_changed` with the new commit |
| Bring in | The engine's branch moved forward to that commit, the author name came through |
| Publish again after the remote moved on | Refused: "already has commits that Mission Control does not" |

Not exercised for real: the browser editor itself (the link format `…/-/edit/<branch>/<file>` is GitLab's standard one, but nobody opened it), and an iteration that actually reached the manual-fix state against GitLab.

## Defect fix and brownfield, with real Claude on gitlab.com (added later the same day)

All three runs used the cheap model with bounded runs. Each ended with a merge request that a script merged after its pipeline passed, and then COMPLETED.

| Run | Iteration | Calls | Cost | Result |
|---|---|---|---|---|
| Defect fix: an empty title left a leading space | I-0005 | 20 | $0.17 | MR !3 merged. `formatLink('', url)` returns `<url>` |
| Brownfield: add `formatLinks` to the existing file | I-0006 | 21 | $0.18 | MR !4 merged. Discovery produced a baseline that a person approved at G0 |
| Defect fix again, after the change below: titles are trimmed | I-0007 | 13 | $0.10 | MR !5 merged. `formatLink` trims, `formatLinks` kept |

**Finding.** In the first two runs the specification and planning stages blocked twice each with "the target file is not in the repository", because those agents see no code. Each block needed an owner answer. After AUTO-ADR-064 the third run needed none: 13 calls instead of 20, and no analysis blockers.

**Things a person reading the merge request would notice.** The first fix also treats a whitespace-only title as empty, which the owner did not ask for. In the third run the impact assessment called the architecture affected because no approved architecture was supplied, so the architecture stage ran instead of being skipped.

Each run stopped once with "merged, but the pipeline … is running" and needed a second Unblock. The merge phase now waits for that pipeline itself (AUTO-ADR-066). That was tested with the in-memory GitLab and has not yet been seen on gitlab.com.

## A second release, with the baseline read from GitLab (added later the same day)

After the three iterations above, release `1.0.0.1` was proposed and published on gitlab.com.

| What | Result |
|---|---|
| Version | `1.0.0.1`, proposed from `1.0.0.0` |
| Baseline | Read from the `v1.0.0.0` tag on GitLab: frontend `ea84bb78…`. No local copy of the first release was used |
| Scope | The three iterations merged since (I-0005, I-0006, I-0007). 6 commits in the frontend. The orchestration project changed too, by the release documents |
| Commits nobody approved | None. The first release needed them accepted by name |
| Result | Documents merged first, then tags `v1.0.0.1` in both projects, and the package `agentic-release` `1.0.0.1` with `release-notes.docx`, `transition-plan.docx` and `release-manifest.json` |

Tags on the frontend project afterwards: `v1.0.0.1`, `v1.0.0.0`.

## Recorded architecture assessments (AC-54)

Three requirement sets went through the live architecture phase with real Claude (cheap model, about $0.01 in all) and the answers were recorded in `engine/test/fixtures/architecture-cases.json`:

| Case | Backend | Deployment | Optional patterns | Frontend |
|---|---|---|---|---|
| Bookmarks CRUD, about 50 users | layered | modular monolith | none | component per page |
| Loan workflow, many rules, external bureaus, heavy reads | hexagonal | modular monolith | CQRS, transactional outbox | feature-based SPA |
| One field added to an existing monolith | feature-based (as the baseline) | modular monolith | none | feature-based SPA (as the baseline) |

The tests check properties of these recordings: catalogue options only, a separate rationale for backend, topology and frontend that cites the case's requirement ids, nothing optional for the simple case, a richer backend and patterns for the complex one, microservices never chosen without a stated need, and the baseline kept for the brownfield case.

## Release failure paths (added later the same day)

Run on the sandbox by a script that played the person. It changed `main` of the frontend project through merge requests and put the CI file back afterwards (checked byte for byte).

| Scenario | What happened |
|---|---|
| `main` goes red: a merge request that makes the CI job exit 1, merged | The preview showed no problem and the release was authorized. The documents merge request was merged (documents come first), then the release stopped at WAITING_PIPELINES: "pipeline … for 76a737e4773b is failed (failing job: test)". No tag was created. Canceled by hand |
| Net change is nothing: the CI file broken, then restored | The preview said "Nothing has changed since the last release". The comparison is of content, not of commits |
| `main` moves after a release was prepared | The release stopped: "main is at …, but this release was prepared for …. Cancel it and authorize a new one" |
| A tag `v1.0.0.2` made by hand at an older commit, then a real change released | The release went through documents and pipelines, and stopped at TAGGING: "tag v1.0.0.2 already exists at 466f56ed4b9d, but this release verified 8d87c8e0bbea. A person has to look at it; it will not be moved." The orchestration project got no tag. The hand-made tag was unchanged and was removed by the script afterwards |

**Found and changed.** The conflicting tag was found only after the documents had been merged and the pipelines had passed. The preview now checks for a tag of the proposed name in each project that will be tagged and reports it before anything is prepared (AUTO-ADR-067). The red `main` is deliberately still caught at the pipeline gate, because the pipeline can still be running when a release is proposed.

**Not exercised for real.** A failure after the first tag (PARTIAL_TAG) could not be provoked without breaking the token mid-run. A backend project does not exist in the sandbox, so the three-tag case and "backend stays pinned" remain tested against the in-memory GitLab only. A lost reply is also still in-memory only.

