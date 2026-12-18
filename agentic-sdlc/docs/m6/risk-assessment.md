# Risk assessment

**Status: approved for sandbox use on 17 December 2026**, under the four conditions below. Production use is not approved.

## Short version

Reasonable to use now for **simulated runs, and for live runs on a throwaway repository against a sandbox GitLab group**. Not ready for a production repository or a production GitLab. R1 and R2 are the reasons.

## Risks

Ordered by how much damage and how likely.

| # | Risk | How bad | How likely today | What limits it now | What would close it |
|---|---|---|---|---|---|
| R1 | **Code from a repository or an agent runs on your PC.** Verification runs the configured build and test commands, which execute that code as your user | High: your files, your sessions | Medium on a repository you do not fully control | Commands are chosen by a person, no shell, a filtered environment, a timeout. **A repository can be set to run its checks in a container** with no network and only the checkout mounted | Turn the container on for every repository you do not fully control. It is off until you do, and has been verified with podman on Linux, not yet with Docker Desktop on Windows |
| R2 | **The GitLab integration has met a real GitLab only once.** On 18 December one feature and one release ran on a gitlab.com sandbox ([evidence](evidence/real-gitlab.md)). The API behaved like the stand-in; four engine bugs were found and fixed. Failure paths, a backend repository, a second release and a self-hosted GitLab have still not been tried | Medium: a wrong tag or a missed protection | Low to medium: the common path works, the rest is unproven | Separate release token (in the sandbox run both were the same token), tags protected and never moved or deleted, drift checks | The failure paths on the sandbox, then a run on self-hosted GitLab Free at your version |
| R3 | **GitLab Free cannot enforce everything the plan wants.** No required MR approval rules, no push rules, no built-in dependency scanning | High: a person with Maintainer can merge around the process | Depends on who has Maintainer | Protected branches, pipeline gate before tags, unapproved commits block a release | Decide on compensating controls or a paid tier |
| R4 | **An agent writes wrong or insecure code that passes its checks** | High | Medium: checks are only as good as their tests | Human G5 approval, path limits, merge by a person | Review the merge request as you would a new colleague's. Add SAST and dependency scanning to the required jobs |
| R5 | **A handoff file is forged.** It carries approvals and is protected by a hash, not a signature | Medium | Low while you only import your own files | Owner-only import, scope checks, code is verified against git | Sign handoff files |
| R6 | **Prompt injection through requirements or source code.** Files that configure or instruct the agent are neutralised; ordinary text the agent reads can still try to steer it | Medium | Low to medium | No shell, no network tools, path-limited writes, checks and G5 after the agent | Nothing closes this fully. Keep the human gates |
| R7 | **Spending runs higher than expected.** The iteration limit is checked between agent runs, so parallel runs can overshoot it | Low: bounded by per-run cap × running agents | Medium | `--live-budget` per run, `--iteration-budget` per iteration | A workspace-wide cap |
| R8 | **Two computers work on one workspace at once.** The writer lease covers implementation and merge, not releases, and iteration numbers are per computer | Medium | Low with one operator | Writer lease, merge check requires the verified commit, tag conflicts block | Lease releases too; make iteration ids unique across computers |
| R9 | **Database work is barely proven.** A reference app migrates and passes its tests against Oracle Database Free. A real backend iteration has now run against Oracle Database Free (I-0008, see `evidence/real-gitlab.md`): the checks executed and caught real defects, but the iteration did not finish by itself | High for anything with a backend | Medium to high on first real use | Verification blocks when Oracle is not ready. Readiness now needs a passing check you configured | A backend iteration that completes, then the same against your Oracle version |
| R10 | **Local roles are not access control.** Whoever starts the service picks `--role` | Medium in a shared setting | Low on a personal PC | Loopback only, one-time launch link | Do not expose it to a network. Remote use needs real identities |

## Conditions of the approval

1. One person, on their own PC, holding both tokens.
2. Only repositories whose build scripts that person would run by hand.
3. A sandbox GitLab group until R2 is closed. One run is not closing it.
4. A person reads every merge request before merging it.

## Decision

- [x] Approved for sandbox use under the conditions above
- [ ] Approved with changes:
- [ ] Not approved

Name, date: Ali (owner), 17 December 2026. Given in the Claude Code session, answering: "Do you approve it for sandbox use (your own PC, trusted repos, a sandbox GitLab group, you review every merge request)?" with "Yes go ahead".
