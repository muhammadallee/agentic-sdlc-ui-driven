# Threat model (v1, milestone M0)

Scope: the initial single-host deployment from plan §1.1. Mission Control, the control API and the engine run on one developer machine, bound to loopback, and drive Claude Code, Spec Kit and GitLab. Remote or multi-user deployment needs its own threat model.

## Assets

1. GitLab tokens, especially the release token.
2. Protected branches and release tags: the ability to change what ships.
3. Human approvals: the fact that a person approved exactly these inputs.
4. The journal and canonical artifacts: the record of what happened.
5. Everything else on the developer's machine that a misdirected agent could read or overwrite.
6. Oracle credentials.

## Trust boundaries

```mermaid
flowchart LR
  subgraph Untrusted
    W[Other websites in the browser]
    R[Repository text, requirement uploads, Brownfield code]
    M[Model output]
  end
  subgraph Host["Developer machine"]
    UI[Mission Control UI] -->|B1: cookie + Origin + CSRF| API[Control API 127.0.0.1]
    API -->|B2: session-derived actor| E[Engine]
    E -->|B3: scoped flags, temp workspace| C[Claude Code / Spec Kit]
    E -->|B4: role-specific token| G[GitLab]
    E -->|B5: single writer| J[(SQLite journal)]
    E -->|B6: reference only| K[OS credential store]
  end
  W -.-> API
  R -.-> C
  M -.-> E
```

## Threats and controls

Status: **Proven** = demonstrated by an M0 spike or test. **Designed** = the contract exists; enforcement is built and tested in the named milestone.

| ID | STRIDE | Threat | Control | Status | Tested by |
|---|---|---|---|---|---|
| T01 | Spoofing | A web page the user visits calls the loopback API | Loopback bind; launch token exchanged for an HttpOnly SameSite=Strict cookie; Origin allow-list; Host header check against DNS rebinding; CSRF header on mutations | Designed, M1 | AC-01, AC-25 |
| T02 | Spoofing | A client claims to be an approver | Actor and role come from the session. `MutationEnvelope` rejects a client-supplied actor | Proven (contract), enforcement M1 | AC-11, AC-45 |
| T03 | Elevation | An agent approves its own gate or moves state | No transition grants anything to the `worker` role; gate decisions are owner/approver only | Proven (table tests), enforcement M1 | AC-11, AC-18 |
| T04 | Elevation | **An agent with file tools writes or reads outside its workspace** | Permission rules must be path-scoped: `Read(./**)`, `Edit(./**)` with `--permission-mode dontAsk`. **A bare `Write` or `Read` allow rule is unsafe: S1b showed it writes and reads outside the working directory with no denial.** The coordinator also diffs the workspace and applies only expected paths | Proven (S1b, S2) | AC-05, AC-18, AC-30 |
| T05 | Elevation | An agent runs shell commands | No Bash or PowerShell in the tool set. Where Spec Kit needs a script, the engine runs it and passes the output in | Proven (S1, S2) | AC-14, AC-30 |
| T06 | Tampering | Instructions planted in a repo or requirements file steer the agent | Repo text is data. Tool set, permission rules, gates and policy are enforced outside the model. User settings and MCP servers are not loaded into agent runs (`--setting-sources`, `--strict-mcp-config`). Project settings from an untrusted repo must never be loaded: agents run in an engine-built workspace | Partly proven (S1); Brownfield case M6 | AC-30 |
| T07 | Tampering | Path traversal or a junction redirects a canonical write | `resolveInside` resolves links and junctions before the containment check | Proven (S5 tests, incl. junction escape) | AC-15, AC-30 |
| T08 | Tampering | Crash mid-write leaves a half-written state file | Temp file + fsync + rename with bounded retry; journal intent before the write | Proven (atomic write tests); journal M1 | AC-27 |
| T09 | Tampering | Approved content changes after approval | Gate packets bind artifact hashes and commit SHAs; decisions use compare-and-swap revisions | Designed, M1 / M3 | AC-12, AC-31 |
| T10 | Tampering | A release tags code that did not pass CI | No transition path reaches TAGGING without WAITING_PIPELINES and READY_TO_TAG; `begin_tagging` re-checks pipelines, heads and approvals | Proven (table tests), enforcement M4 | AC-35, AC-36, AC-38 |
| T11 | Repudiation | Nobody can tell who approved or why | Append-only event journal with actor, role, revision and time; decided gate packets must name a human | Proven (contract), journal M1 | AC-11, AC-17 |
| T12 | Info disclosure | Tokens end up in Git, prompts, logs or handoffs | Tokens live in the OS credential store. Remotes with embedded credentials fail validation. Handoff and Oracle profile schemas reject unknown fields. Agent runs get no GitLab token | Proven (contracts, S5 keyring); log redaction M1 | AC-46 |
| T13 | Info disclosure | Oracle credentials leak into config or the UI | `OracleProfileRef` holds a `credential_ref` only; no password or connection-string field exists | Proven (contract tests) | AC-46, AC-57 |
| T14 | Info disclosure | Agent process inherits secrets from the engine's environment | Build the child environment from an allow-list. (The M0 spikes only strip Claude session variables; an allow-list is required for M3) | Designed, M3 | AC-46 |
| T15 | Elevation | A development agent uses the release token | Separate identities for provisioning, development/MR, monitoring and release; only the release coordinator can read the release token | Designed, M2 / M4 | AC-46 |
| T16 | DoS / cost | An agent loops or spends without limit | `--max-budget-usd` per run, wall-clock timeout with process-tree kill, 3-pass cap, bounded retries | Proven for budget and kill (S1); counters M1 / M5 | AC-13, AC-44 |
| T17 | Tampering | Two machines write the same workspace | Single active writer with a fenced lease; handoff required to move | Designed, M5 | AC-47 |
| T18 | Spoofing | A substitute database makes tests pass falsely | Maven enforcer bans other drivers; integration tests assert the product name is Oracle | Enforcer proven (S4); live assertion blocked on Docker | AC-56, AC-57 |
| T19 | Tampering | Malicious dependency or build script in generated code | Review install and build scripts before execution; run verification in a controlled environment; SCA and secret scanning in CI | Designed, M3 / M6 | AC-21 |
| T20 | Repudiation / Tampering | Someone edits the local SQLite journal | Local state is a rebuildable projection. Governance records are committed through protected GitLab MRs with integrity-bound event batches | Designed, M2 / M5 | AC-16, AC-28 |
| T21 | Elevation | A built page that nobody has approved yet uses the session of the person who tries it | A host name of its own for each version, so it gets no cookie; a content policy that lets it talk only to itself; no service worker; no links among its files; only while G5 waits for that commit. It can still send the browser to another address | Proven (preview tests, browser test; cookies also tried in Edge and Firefox) | AUTO-ADR-129 |

## Known limits of local mode

- Anyone with access to the OS account can act as any configured role. Separation of duties is a workflow aid here, not a security control. Remote mode must verify identity independently.
- Claude Code's permission system is the enforcement point for T04 and T05. It is re-verified on every Claude Code upgrade by re-running `spikes/s1-claude-adapter/`, and backed by the coordinator's diff check. It is not an OS sandbox.
- GitLab Free cannot enforce MR approval rules, so "a second person reviewed this" cannot be guaranteed on the target instance (AUTO-ADR-009).
