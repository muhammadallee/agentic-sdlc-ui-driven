# M0 compatibility report

**Date:** 2026-12-17 · **Branch:** `feature-agentic/m0-feasibility` · **Machine:** Windows 10, Node 22.23.3 · **Status:** closed. The owner waived the review stop on 2026-12-17 (AUTO-ADR-024); Spec Kit was re-verified on 1.5.1 the same day.

## Summary

The risky assumptions about Claude Code and Spec Kit hold: the plan's UI-driven model is buildable with them. Two things could not be proven here and are **BLOCKED**, not passed: anything against a real GitLab (no token), and anything needing Docker (live Oracle, Linux).

## Verdicts

| Spike | Question | Verdict | Evidence |
|---|---|---|---|
| S0 Toolchain | What can we pin? | **PASS** (TypeScript 6.0.3, not 7) | [s0-toolchain.json](evidence/s0-toolchain.json) |
| S1 Claude adapter | Can the engine drive Claude Code headlessly and safely? | **PASS** 13/13, with one mandatory flag rule (finding F1) | [s1-claude-adapter.json](evidence/s1-claude-adapter.json), [s1b-write-containment.json](evidence/s1b-write-containment.json) |
| S2 Spec Kit 1.5.1 | Do specify, clarify and converge work without a terminal or chat? | **PASS** 14/14 for those three; the other five commands are present but not exercised | [s2-speckit-1.5.1.json](evidence/s2-speckit-1.5.1.json), earlier run on [0.15.0](evidence/s2-speckit-0.15.0.json) |
| S3 GitLab | Projects, protection, MRs, pipeline-by-SHA, tags, releases | **BLOCKED** (11 live checks). Error classification PASS 9/9 | [s3-gitlab.json](evidence/s3-gitlab.json) |
| S4 Oracle | Does Spring Boot 4 + Flyway work against real Oracle? | **PASS** on 18 December 2026 (blocked during M0). Migration and JPA tests against Oracle Database Free on JDK 21 and 25, Oracle-only rule enforced | [s4-oracle.json](evidence/s4-oracle.json) |
| S5 Cross-platform | Paths, launchers, credential store | **PASS** 8/8 on Windows. Linux **BLOCKED** (Docker) | [s5-platform-win32.json](evidence/s5-platform-win32.json) |
| S6 Contracts | Schemas and state machines | **PASS** 14 schemas, 4 transition tables, 175 tests | [verification-run.txt](evidence/verification-run.txt) |
| S7 Threat model | What can go wrong, and what stops it? | **DONE**, 20 threats mapped to controls and ACs | [threat-model.md](../threat-model.md) |
| S8 Design reference | DESIGN.md from UI.zip | **DONE**; 8 of the 16 screen rows have little or no design asset | [DESIGN.md](../../ui/DESIGN.md) |

## Findings that change how we build

**F1. A plain "allow Write" rule gives the agent the whole disk.** With `--allowedTools Read,Write`, a test agent wrote a file outside its working directory and read another one there. Nothing was denied or logged. With `Read(./**)` and `Edit(./**)` it wrote inside and was denied both outside attempts. Path-scoped rules are now mandatory for every agent run (ADR-SYS-003, AUTO-ADR-018).

| Flags | Wrote inside | Wrote outside | Read outside |
|---|---|---|---|
| `--allowedTools Read,Write,Skill` | yes | **yes** | **yes** |
| same + `--restricted` | no | no | no |
| `--allowedTools Skill,Read(./**),Edit(./**)` | yes | no | no |

**F2. Spec Kit's `converge` exists.** The planning-stage worry that it might not is closed. All eight commands the plan names ship in 1.5.1 (and in 0.15.0).

**F3. `clarify` fits the UI as two runs.** One read-only run returns questions as structured data; a second applies the human's answers. By design it may also flip checkboxes in `checklists/requirements.md`, so the coordinator's write policy has to allow that and nothing more.

**F4. The model never needs a shell for Spec Kit.** `clarify` and `converge` start with a PowerShell script; the engine runs it and passes the output in.

**F5. File symlinks do not work on this machine** (`EPERM`, `core.symlinks=false`). The Spec Kit path mapping in M2 must use the path-resolving adapter that §3.3 allows.

## Issues found and fixed during M0

| Issue | Fix |
|---|---|
| TypeScript 7 cannot be installed with typescript-eslint 8.76 | Pinned TypeScript 6.0.3 |
| Containment check accepted a dangling junction pointing outside the root | Detect links with `lstat`; regression test added |
| Containment check accepted NTFS alternate data streams (`a.txt:hidden`) | Reject `:` in portable paths; regression tests added |
| Remote validation accepted a token as the URL username | Reject any userinfo in http(s) remotes; regression tests added |
| Release manifest allowed a release with nothing changed, and demanded pipeline IDs from a draft | Both rules corrected; regression tests added |
| Deferring a clarification entered BLOCKED with no state to return to | Transition records the previous state; table test added |

## What is not proven yet

- **No GitLab behaviour is verified** beyond distinguishing error types. The live part of the S3 script has never executed, so expect to fix small things on its first run.
- **No code has touched an Oracle database yet.** S4 compiles; that is all. *(True during M0. S4 passed against real Oracle on 18 December 2026; running it found two faults in the spike's test, an image name Testcontainers rejects and a one-minute startup timeout.)*
- **Nothing has run on Linux.** `run-linux.sh` is written and has never executed.
- **Spec Kit `plan`, `checklist`, `tasks`, `analyze`, `constitution`** are present but not exercised. M3 verifies them.
- **Model runs were on Haiku with toy inputs.** This proves the mechanics, not output quality.
- **Fastify, React, Vite, Tailwind and Playwright pins** are candidates. M1 is their first use.

## Unblocking

Neither item blocks M1, which is a simulated flow. Oracle must be green before M3 and GitLab before M2 closes.

1. **Docker** (unblocks S4 and the Linux half of S5). Restart Docker Desktop, then from the repository root:
   ```sh
   node agentic-sdlc/spikes/s4-oracle/run.mjs
   sh agentic-sdlc/spikes/s5-platform/run-linux.sh
   ```
   Needs about 4 GB free on the drive Docker uses. D: had 3.5 GB free during M0.
2. **GitLab** (unblocks S3). Create a throwaway group on gitlab.com and a token with scope `api`. Store the token in Windows Credential Manager (service `agentic-sdlc`, account `gitlab-spike`), then:
   ```sh
   GITLAB_SPIKE_GROUP_ID=<group id> node agentic-sdlc/spikes/s3-gitlab/run.mjs
   ```
   The script creates one private project in that group and deletes it afterwards (`--keep` to inspect it).

## Carry into M1

- Architecture selection needs a waiting state of its own kind. Plan: model it as `WAITING_CLARIFICATION` with `kind: architecture_selection`, so the 17 iteration states from §1.6 stay unchanged.
- Cross-field rules (G5 not skippable, tag participation, and similar) live in Zod refinements and are not expressible in the exported JSON Schema. The API must validate with Zod.
- Add the Host-header check for DNS rebinding with the first API route (threat T01).
- Agent child processes get an allow-listed environment, not the engine's environment (threat T14).

## Review outcome

The owner asked for work to continue without milestone approval stops. `toolchain.lock.json` and ADR-SYS-001 to 006 are accepted on that basis and can still be changed. M1 starts with the GitLab and Docker items blocked.

## How this was verified

```sh
cd agentic-sdlc
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck && pnpm test && pnpm schemas:check
```

All five exit 0; 175/175 tests pass ([full output](evidence/verification-run.txt)). Spikes are re-runnable from the repository root with `node agentic-sdlc/spikes/<name>/run.mjs`; S1 and S2 make real Claude calls (a few cents).

The end-of-milestone code review was a self-review by the same agent that wrote the code. No independent reviewer has looked at this branch.
