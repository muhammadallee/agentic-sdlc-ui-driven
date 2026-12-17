# ADR-SYS-006: Shape of the Spec Kit adapter

## Status
Accepted 2026-12-17 (owner waived milestone approval stops, AUTO-ADR-024).

## Context
Spec Kit 1.5.1 (first spiked on 0.15.0) ships every command the plan names, including `converge`, as Claude Code skills. `clarify` is written as a conversation, and `clarify` and `converge` begin by running a PowerShell script (spike S2).

## Decision
- Run each command in an engine-built temporary workspace that is not a git repository.
- The engine runs Spec Kit's prerequisite script and passes its JSON output into the prompt. The model gets no shell.
- `clarify` is two runs: a read-only run that returns questions as structured data, then an apply run carrying the human's answers from Mission Control.
- The coordinator enforces the write set per command: `specify` writes the feature directory and `feature.json`; `clarify` may change `spec.md` and flip checkboxes in `checklists/requirements.md`; `converge` may only append to `tasks.md`.
- Canonical paths are mapped by the adapter, not by symlinks.

## Alternatives
- Give the model PowerShell for the prerequisite script: unnecessary privilege.
- One interactive clarify session kept open while the human thinks: fragile across restarts and forbidden by §4.1.
- File symlinks into canonical paths: not available on this Windows machine (S5: `EPERM`).

## Consequences
S2 passed 14/14 with this shape on Spec Kit 0.15.0, and again unchanged on 1.5.1, which is the pinned version (AUTO-ADR-023). The engine uses a `specify` installed from the pinned commit and does not rely on whatever is on PATH. `plan`, `checklist`, `tasks`, `analyze` and `constitution` are present but were not exercised in M0; M3 verifies each before relying on it.

## Related Requirements
Plan §3.3, §4.1, §4.4; AC-14, AC-22, AC-23, AC-48.
