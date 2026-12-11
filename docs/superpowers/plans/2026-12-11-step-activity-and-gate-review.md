# Step Activity and Gate Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the work-item step log use Intention Chat's human-readable activity presentation and give both gate-review surfaces evidence-rich decision context.

**Architecture:** Add a shared, presentation-safe activity entry model and renderer, with adapters for Grill events and run events. Keep event contracts and Intention Chat grouping intact. Share gate-review details across the execution banner and dashboard dialog, loading run events and file changes where the quick review needs them.

**Tech Stack:** React, TypeScript, Vitest, existing React Query hooks and shared UI components.

**Spec:** [2026-12-11-step-activity-and-gate-review-design.md](../specs/2026-12-11-step-activity-and-gate-review-design.md)

## Global Constraints

- Keep existing run-event and Grill-event contracts; add source adapters into a shared, presentation-safe activity model rather than migrating event schemas.
- Keep current responsive desktop, web, and mobile behavior and use the established tokens and shared UI primitives.
- Preserve visible failures, streaming updates, status, duration, and useful result details.
- Include pros and cons only if supplied as explicit review evidence; otherwise prioritize the step's summary, changed files, decision outcomes, and optional audit note.
- The worktree contains unrelated uncommitted changes; preserve them and integrate with existing changes in every touched file.

## Review Focus

- A failed command or tool result remains unmistakably failed even when its output is empty or malformed; test in `activityModel.test.ts`.
- Unknown tool names and incomplete event payloads produce safe, useful descriptions rather than raw “Used …” labels or crashes; test in `activityModel.test.ts`.
- Tool result details remain available without exposing raw search terms or command text in the activity summary; test in `activityModel.test.ts`.
- Missing workflow or rejection metadata never creates an assumed outcome; test in `gateKind.test.ts` and gate-review component tests.
- Missing changed files or handoffs does not create broken links, empty review sections, or fabricated recipients; test both gate-review surfaces.

---

### Task 1: Share the activity parser and renderer

**Files:**
- Create: `app/src/features/activity/activityModel.ts`
- Create: `app/src/features/activity/ActivityItem.tsx`
- Create: `app/src/features/activity/__tests__/activityModel.test.ts`
- Modify: `app/src/features/grill/GrillTranscript.tsx`
- Modify: `app/src/features/execution/logLines.ts`
- Modify: `app/src/features/execution/StepLog.tsx`
- Modify: `app/src/ui/Terminal.tsx`
- Test: `app/src/ui/__tests__/Terminal.test.tsx`
- Test: `app/src/features/execution/__tests__/logLines.test.ts`
- Test: `app/src/features/grill/__tests__/GrillScreen.test.tsx`

**Interfaces:**
- Produces `ActivityEntry` with `id`, `category`, `label`, `state`, optional `path`, `description`, `durationMs`, `result`, `change`, and `subagent` fields.
- Produces `normalizeGrillActivity(event: GrillEvent): ActivityEntry | null`.
- Produces `normalizeRunActivities(events: RunEvent[], execIds: string[]): ActivityEntry[]`, pairing each tool call with its result before producing entries.
- Produces `ActivityItem({ entry, surface }: { entry: ActivityEntry; surface: 'conversation' | 'step-log' })`.
- Adds `renderLine?: (line: TerminalLine) => ReactNode` to `TerminalProps`; StepLog uses it to render normalized activity entries through the shared `ActivityItem` without coupling `@/ui` to feature code.
- Keeps `groupActivityEvents` and `linesFor` as source-specific chronology/grouping functions; their activity entries use the shared normalizers.

- [ ] **Step 1: Add failing parser tests** for Grill and run events: readable create/edit/read/search/command labels, running/completed/failed status, durations, change counts, result detail, unknown tools, and absent or invalid fields. Assert summaries do not expose raw search input or bare exit codes.
- [ ] **Step 2: Run the focused tests and verify they fail** with the missing shared model/normalizers.

Run: `npm --prefix app test -- src/features/activity/__tests__/activityModel.test.ts`
Expected: FAIL because the shared normalizers are not implemented.

- [ ] **Step 3: Implement the shared entry model, source normalizers, and `ActivityItem`** in the two new feature files. Keep operation summaries concise and move useful result detail into an accessible disclosure.
- [ ] **Step 4: Add a typed `renderLine` override to `Terminal`** and test that custom rows render while the default Terminal rendering remains unchanged.
- [ ] **Step 5: Adapt Grill activity rendering and the step log** to use `ActivityItem` and the shared normalizers. Preserve Intention Chat grouping, streaming, errors, plans, gate notices, pause/resume behavior, and auto-scroll.
- [ ] **Step 6: Run the focused activity, log, Terminal, and Grill tests.**

Run: `npm --prefix app test -- src/features/activity/__tests__/activityModel.test.ts src/features/execution/__tests__/logLines.test.ts src/ui/__tests__/Terminal.test.tsx src/features/grill/__tests__/GrillScreen.test.tsx`
Expected: PASS; existing Grill activity interactions and step-log non-activity lines remain intact.

### Task 2: Enrich both gate reviews

**Files:**
- Create: `app/src/features/execution/GateReviewDetails.tsx`
- Modify: `app/src/features/execution/GateBanner.tsx`
- Modify: `app/src/features/execution/gateKind.ts`
- Modify: `app/src/features/execution/useExecution.ts`
- Modify: `app/src/features/dashboard/GateDialog.tsx`
- Test: `app/src/features/execution/__tests__/gateKind.test.ts`
- Test: `app/src/features/execution/__tests__/ExecutionScreen.test.tsx`
- Test: `app/src/features/dashboard/__tests__/DashboardScreen.test.tsx`

**Interfaces:**
- `GateReviewDetails` accepts the existing gate context plus `repo` and `itemKey`; it renders the summary, relevant review/changed files, decision effects, and explicit handoffs when available.
- The dashboard review obtains run events and changes with `useRunEventLog` and `useChanges`, then builds the same `StepGroup`, `GateContext`, and `GateReviewDetails` inputs used by the execution review.
- Gate effect descriptions derive from `WorkflowStepDef.on_reject`; the approval description says the run continues and names a next step only when the workflow provides an unambiguous one.
- The execution review passes the active event/change loading and error state into the shared details; failures must not appear as empty evidence.
- Handoff rows derive only from explicit waiting questions with `kind === 'handoff'`; include an approver only when supplied. Omit the handoff section when none are configured.

- [ ] **Step 1: Add failing gate tests** for `abort`, `skip`, and `retry` rejection effects; only naming a direct unconditional successor; relevant changed-file links opening the in-app viewer; explicit handoff questions/approvers; missing workflow/files/handoffs; and execution loading/error feedback instead of false empty evidence.
- [ ] **Step 2: Run the focused gate tests and verify the new assertions fail.**

Run: `npm --prefix app test -- src/features/execution/__tests__/gateKind.test.ts src/features/execution/__tests__/ExecutionScreen.test.tsx src/features/dashboard/__tests__/DashboardScreen.test.tsx`
Expected: FAIL on the new outcome, file-link, and handoff assertions.

- [ ] **Step 3: Implement the shared gate details and evidence-based outcome descriptions** using the workflow, run, changed-file, and waiting-question data already returned by the API.
- [ ] **Step 4: Use the shared details in both gate surfaces**; retain gate actions, role checks, optional notes, quick-review full-screen link, and file-viewer behavior.
- [ ] **Step 5: Run the focused gate tests.**

Run: `npm --prefix app test -- src/features/execution/__tests__/gateKind.test.ts src/features/execution/__tests__/ExecutionScreen.test.tsx src/features/dashboard/__tests__/DashboardScreen.test.tsx`
Expected: PASS; both surfaces expose the same evidence without changing decision permissions or payloads.

### Task 3: Document the user-visible behavior and validate the app

**Files:**
- Create and track: `docs/superpowers/specs/2026-12-11-step-activity-and-gate-review-design.md`
- Create and track: `docs/superpowers/plans/2026-12-11-step-activity-and-gate-review.md`
- Modify: `docs/app.md`
- Modify: `design/DESIGN.md`
- Modify: `design/patterns/grill.md`

- [ ] **Step 1: Track the approved design and implementation plan** despite the repository's `/docs/superpowers` ignore rule, then update the app guide, shared design conventions, and canonical Grill pattern guide to describe the shared human-readable step activity, expandable result details, gate file links, evidence-based outcomes, and omission of unconfigured handoffs. Keep Grill-specific conversation rules in `design/patterns/grill.md` rather than duplicating them in the broader guides.
- [ ] **Step 2: Run the complete app test suite.**

Run: `npm --prefix app test`
Expected: PASS.

- [ ] **Step 3: Run TypeScript validation.**

Run: `npm --prefix app run typecheck`
Expected: PASS.
