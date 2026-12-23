# Agentic SDLC design reference

The implementation reference for how the page looks, derived from the supplied UI package (plan §0.2). Behaviour comes from the implementation plan; looks come from here. If this file and the ZIP disagree, the ZIP wins and this file gets fixed.

## 1. Source

| Item | Value |
|---|---|
| Package | `agentic-sdlc/ui/design-source/UI.zip` |
| SHA-256 | `f0bc7a35453cc799866cf745dbd8fed345b0d98d79b4b0066e96411d82235b1b` |
| Primary reference | `src/` (React 19 + Tailwind 4 app) |
| Supplementary reference | `design/DC-AI-SDLC_Mission_Control.html`, only for screens `src/` does not have |

The choice of primary reference is recorded in AUTO-ADR-001.

## 2. Tokens

Copied from `src/index.css`. M1 copies the `@theme` block unchanged and uses the token names, never raw hex values.

### Colour

| Role | Base | On base | Muted | On muted |
|---|---|---|---|---|
| primary | `#2563EB` (hover `#1D4ED8`) | `#FFFFFF` | `#EFF6FF` | `#1E40AF` |
| success | `#16A34A` | `#272727` | `#DCFCE7` | `#166534` |
| warning | `#D97706` | `#2A2A2A` | `#FEF3C7` | `#92400E` |
| danger | `#DC2626` | `#FFFFFF` | `#FEE2E2` | `#991B1B` |
| accent (human input needed) | `#7C3AED` | `#FFFFFF` | `#F3E8FF` | `#5B21B6` |
| info | `#0284C7` | `#131313` | | |

| Neutral | Value |
|---|---|
| background / on-background | `#F8FAFC` / `#0F172A` |
| surface, surface-raised / on | `#FFFFFF` / `#0F172A` |
| surface-sunken / on | `#F1F5F9` / `#0F172A` |
| border / border-strong | `#E2E8F0` / `#CBD5E1` |
| foreground / muted / subtle | `#0F172A` / `#475569` / `#64748B` |

### Shape and spacing

| Radius | | Spacing | |
|---|---|---|---|
| sm | 6px | xs | 4px |
| md | 8px | sm | 8px |
| lg | 12px | md | 12px |
| xl | 16px | lg | 16px |
| full | 9999px | xl | 24px |
| | | 2xl | 32px |
| | | 3xl | 48px |

### Type

Font stack: `"Dubai", "Plus Jakarta Sans", sans-serif`. Monospace: `"JetBrains Mono", monospace`. Icons: Material Symbols Outlined, plus `lucide-react` for check, pause, refresh and close. Fonts are served by the app, not a CDN. Dubai is used only if installed locally (AUTO-ADR-007).

| Token | Size / line height | Weight | Tracking |
|---|---|---|---|
| display | 28px / 34px | 600 | -0.5px |
| h1 | 22px / 28px | 600 | |
| h2 | 18px / 24px | 600 | |
| h3 | 15px / 20px | 600 | |
| body | 14px / 21px | 400 | |
| body-sm | 13px / 19px | 400 | |
| label | 12px / 16px | 500 | 0.2px |
| mono | 12px / 17px | 400 | |

### Motion

| Token | Duration |
|---|---|
| state-change | 150ms |
| surface-enter | 200ms |
| surface-exit | 150ms |

Named animations (flow dashes, pulses, icon bob/tilt, slow spin) live in `src/index.css`. All of them are disabled under `prefers-reduced-motion: reduce`, and any new animation must be added to that block.

## 3. Components to reuse

| Component | Source file | What carries over | What changes in M1 |
|---|---|---|---|
| Top bar | `src/components/TopBar.tsx` | 56px sticky header, brand mark, segmented nav, avatar | Nav gains the plan's screens. It shows only the iteration's pages, beside the name. While the work queue is open they start where the content does. Workspaces, Services, Releases and Settings are in the Manage menu. The initials only say who is signed in |
| Work queue sidebar | `src/components/WorkQueueSidebar.tsx` | 240px collapsible sidebar, iteration cards, status pills | Data from the API |
| Phase timeline | `src/components/PhaseTimeline.tsx` | 7-step horizontal stepper, done/current/halted/pending dots | State from engine events; adds pause/resume and blocked reason |
| Details view | `src/components/OverviewView.tsx` | Header block, convergence drawer, agent cards, artifact list | Data from the API; a live run says so, and a simulated run carries no badge |
| Live flow | `src/components/LiveFlowView.tsx` | Pipeline graph, node states, stage inspector | Node state from the engine; hard-coded timings and notes removed |
| Gate dialog | `src/components/ApprovalDialog.tsx` | 560px modal, evidence tiles, comment field, footer layout | Fix gets a target phase; Skip gets rationale, risk and compensating control; G5 shows Skip disabled with a reason; 409 state |
| Clarify dialog | `src/components/ApprovalDialog.tsx` | Question, radio option cards, footer | "Skip" becomes "Defer as blocker"; recommended option marked; free-text answer |
| New iteration dialog | `src/components/NewIterationPanel.tsx` | Modal shell, three flow cards | Becomes step 1 of the creation wizard |
| Status badge classes | `src/utils/statusStyles.ts` | Colour mapping per status | Extended to every plan state (section 5) |

`ServiceDecisionPanel` leads with one answer and one button that says it. The evidence is below it, and another choice opens on request and asks for a reason. `ServiceUndecided` says when a decision comes later. The Placement stage stands in the flow where it is decided, before or after the requirements. `ServicesView` is a list with a detail beside it. Endpoints open in place. An address is a link only when it is a web address.

## 4. Interaction conventions

- Decisions open in a centred modal over a `slate-900/55` scrim with light blur. Escape and scrim click close it without deciding anything.
- One primary action per surface, right-aligned in the footer. Secondary and destructive actions sit on the left.
- Cards: `bg-surface`, 1px `border`, `rounded-lg`, `p-lg`. Nested evidence: `bg-surface-sunken`, `rounded-md`, `p-md`.
- IDs, counters, hashes and durations are monospace with tabular numbers.
- Violet (accent) means "a human is needed". Blue means the machine is working. Do not use violet for anything else.
- Pages use the full width of the window (`page` in `ui.ts`). Long text is held to a readable line length inside its card, and grids gain columns from 1700px. Desktop first; on narrow windows the top nav becomes a horizontal tab strip.
- Navigation: the tabs on the left (Visual Flow, Details) belong to the open iteration; Workspaces, Releases and Settings are on the right. Overview, Artifacts and Code are pages inside Details (AUTO-ADR-090, 092). The workspace name stands above the title of an iteration.
- The work queue is folded on the Visual Flow each time a person arrives there. It is grouped by what an iteration needs: Needs you, In progress, Not started, Paused, Handed off, Completed, Canceled. The last three are closed at first. Hovering an iteration shows a card about it.
- What an iteration needs only now and then (Pause, Export package, Cancel iteration) is in the **More actions** menu (`Menu.tsx`). Start and Resume stay buttons, because they are the next step.
- An artifact is shown as a summary. **View artifact** opens it in a dialog with Formatted and Raw, Copy and Download (`ArtifactDialog.tsx`). The event log is closed until someone opens it.
- Focus: one rule in `index.css`, a 1px slate outline for keyboard focus. Fields darken their border instead. Do not add rings to single controls. Hover styles and tooltips depend on the mouse only, never on focus.
- Errors of an action appear in one notice fixed under the top bar, above dialogs. Problems with a form appear at the top of that form (`FormError.tsx`, or `error` on `Modal.tsx`), where they are seen without scrolling.
- A dialog fits a window of 1280 by 900 without scrolling. Split it into steps or columns before letting it scroll.
- Files are chosen with `FilePicker.tsx`: a bordered area with a button, which also takes a dropped file.
- Panels beside each other have the same height, also when one of them is empty.
- Something that cannot be undone asks first, in a dialog, and says what is kept.
- The Visual Flow is drawn in pixels: lines are level at both ends with rounded corners, and arrowheads are shapes, not stretched markers. Hovering a stage moves its icon a little.
- A review or question opens by itself once, for someone who may decide it. Closing it leaves its button on the page.
- Reviews are wide: the document or code on the left, the decision on the right.
- The page calls the product Agentic SDLC. Texts never mention milestones, plans or how the tool was built.
- Every list of choices uses `Select.tsx`, never a native `<select>`.

## 5. Mapping the prototype onto the plan

The prototype has 7 phases and 4 statuses. The plan has 17 iteration states and gates G1–G5.

### Timeline steps

| Prototype step | Plan phases | Gate that closes it |
|---|---|---|
| Intake | workspace binding, iteration intake | none |
| Reqs | requirements | G1 |
| Spec | specify, clarify | G2 |
| Arch | recommendation, human selection, design and ADRs | G3 |
| Plan | plan, checklist, tasks, analyze, work-package DAG | G4 |
| Build | implementation, verification, converge, security | G5 |
| Release | MRs, merge, release coordination | release authorization (not a G-gate) |

### State colours

| Plan state | Pill style |
|---|---|
| WAITING_GATE, WAITING_CLARIFICATION, REAPPROVAL_REQUIRED, MANUAL_FIX_REQUIRED | accent muted (a human is needed) |
| PROVISIONING, RUNNING, VERIFYING, MR_OPEN, MERGING | primary muted |
| MERGED, COMPLETED | success muted |
| FIX_REQUESTED, PAUSED | warning muted |
| BLOCKED | danger muted |
| DRAFT, READY, CANCELED | sunken with border |

Every pill shows the state name as text. Colour is never the only signal.

## 6. Conflicts found in the package, and how they are resolved

| # | Conflict | Resolution |
|---|---|---|
| D1 | `src/` uses Dubai / Plus Jakarta Sans; the HTML mockup uses Inter | `src/` wins (AUTO-ADR-001) |
| D2 | `src/` opens decisions in a modal; the HTML uses a 360px right review rail | Both: a modal, with the decision in a rail beside the document (AUTO-ADR-087) |
| D3 | Prototype offers Skip on the final sign-off | Plan wins: G5 is non-skippable (AUTO-ADR-005) |
| D4 | Prototype Skip needs only a comment | Plan wins: rationale, risk and compensating control are all required |
| D5 | Prototype Fix has no target phase | Plan wins: target phase is required |
| D6 | Prototype clarify has "Skip" | Plan wins: answer, or defer as a blocker |
| D7 | Prototype labels the final gate "Gate 4" in the live flow | Plan wins: the final gate is G5 |
| D8 | Prototype keeps state in `localStorage` and invents progress client-side | Plan wins: the engine owns state; the UI renders API data only |
| D9 | Prototype loads fonts and icons from CDNs and depends on the Gemini SDK | Fonts are self-hosted, the SDK is dropped (AUTO-ADR-006) |
| D10 | Prototype's success "on" colour is `#272727` on `#16A34A` | Kept as supplied; contrast is checked with axe in M1 and any failure comes back as a finding, not a silent colour change |

## 7. Coverage of the plan's required screens

"Derived" means no design asset exists. Such screens are built from the tokens and components above and are **not** claimed as design-compliant until the owner approves them.

| Plan §11 screen | Coverage | Milestone |
|---|---|---|
| Workspace home | Partial: queue sidebar and empty state in `src/`; rest derived | M1 |
| Iteration creation wizard | Partial: flow picker in `src/`; wizard steps derived; step 2 has a collapsed "Limits for this iteration" section (same fields as the Settings defaults, prefilled, with "Use the defaults") | M1 |
| Workflow timeline | Covered by `src/` | M1 |
| Clarification panel | Covered by `src/` (history and impact derived) | M1 |
| Architecture selection | **Derived** | M1 |
| Oracle database readiness | **Derived** | M1 |
| Gate inbox | Partial: gate dialog in `src/`; inbox list and diffs derived | M1 card, M2 diffs |
| Work package queue | **Derived** (agent cards can be reused) | M5 |
| Agent execution | Covered by `src/` agent cards (tokens and stop controls derived) | M5 |
| Artifact explorer | Partial: artifact list in `src/`, Central Index in the HTML | M2 |
| Quality and convergence | Partial: convergence drawer in `src/` | M3 |
| Manual fix | **Derived** | M3 / M6 |
| GitLab panel | **Derived** | M2 / M3 |
| Release center | **Derived** | M4 |
| Recovery center | Supplementary: Portable Handoff screen in the HTML; job recovery derived | M5 |
| Guidelines / settings | **Derived**, M6; since extended: "Defaults for every iteration" (grouped number fields, a model list, a review checkbox, one "Save defaults" button, disabled until a value changes; read-only for non-owners) | M6 |
