# Work-item Execution Context Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Improve work-item execution review with resizable context panels, item-wide changed files, concise step cards, and detailed usage/pricing information.

**Architecture:** Add an execution-specific three-slot layout with persistent accessible splitters for the Pipeline and context rail. Extend run-step API summaries with server-sourced token pricing, then compose item-wide files in the rail and run/step metrics at the bottom of the center pane using existing execution data.

**Tech Stack:** React, TypeScript, Tailwind CSS, Vitest, Testing Library, MSW, Python, FastAPI, pytest.

**Spec:** [2026-12-11-work-item-execution-context-design.md](../specs/2026-12-11-work-item-execution-context-design.md)

## Global Constraints

- Show resize handles only in the existing wide-desktop three-column layout; narrower layouts and the mobile companion retain their current reflow without handles.
- Follow the existing Documentation and Grill split-pane interaction pattern: pointer dragging, arrow-key resizing by 16 px, bounded widths, and local persistence.
- Use the current desktop column widths as defaults: Pipeline 420 px and context rail 360 px. Clamp Pipeline to 300–520 px and context rail to 300–480 px respectively. Persist widths per repo.
- The rail's Changed files section uses the current item-wide branch/worktree list; the main content keeps selected-step files and does not duplicate the item-wide list when no step is selected.
- Show workflow-provided step name and description where available; fall back to step id and existing type/command context.
- Keep stage-header duration/cost summaries. Remove per-step model, agent, duration, and cost from step cards.
- Show selected-run summary information at the bottom of the main content by default; when a step is selected, show that step's executions within the selected run.
- Keep reported cost distinct from unit rates. Expose exact server-side rates in USD per million tokens where known; unknown rates remain unavailable and are never inferred or hardcoded in the frontend.
- Preserve existing file statuses, loading/error/empty states, read-only preview behavior, and the separate mobile companion layout.

## Review Focus

- Pointer/keyboard resizing reaches both bounds, persists per repo, and restores/clamps invalid saved values.
- A known Claude model returns exact per-million input/output/cache rates (including cache-write multiplier); unknown/unpriced models remain explicitly unavailable.
- No step selected shows selected-run metrics; selecting a step shows only its execution details and preserves per-execution distinctions when attempts use different models.
- Step cards show names/descriptions/status without per-step metrics, including fallback behavior for older workflow definitions.
- The item-wide file list is in the rail, selected-step files remain central, and the no-step, empty/error, preview, and mobile states remain correct.

---

### Task 1: Adding resizable execution panels

**Files:**
- Create: `app/src/features/execution/ExecutionSplitPane.tsx`
- Modify: `app/src/features/execution/ExecutionScreen.tsx`
- Test: `app/src/features/execution/__tests__/ExecutionSplitPane.test.tsx`
- Test: `app/src/features/execution/__tests__/ExecutionScreen.test.tsx`
- Include the approved design note and this plan in this task's commit.

**Interfaces:**
- Produces `ExecutionSplitPane({ repo, pipeline, content, context }: { repo: string; pipeline: ReactNode; content: ReactNode; context: ReactNode })`.
- The Pipeline and context widths default to 420 px and 360 px, use bounds 300–520 px and 300–480 px, and persist under `compose.execution.pipeline-width.${repo}` and `compose.execution.context-width.${repo}`.
- Exposes vertical separators named `Resize Pipeline panel` and `Resize Work item context panel`; the center slot consumes remaining width.

- [ ] **Step 1: Add failing splitter tests**

Add tests that verify both separators' accessible names, orientation, min/max/current values, pointer and arrow-key resizing in 16 px increments, persisted widths per repo, and clamping of invalid/out-of-range saved values.

- [ ] **Step 2: Run the focused splitter test and verify it fails**

Run from `app/`: `npm test -- src/features/execution/__tests__/ExecutionSplitPane.test.tsx`

Expected: FAIL because the execution layout has no resizable separators.

- [ ] **Step 3: Implement `ExecutionSplitPane`**

Use the existing local-storage helper and the app's Documentation/Grill separator pattern. Show separators only at the existing wide-desktop breakpoint and preserve the current below-wide grid/reflow.

- [ ] **Step 4: Integrate the existing Pipeline, content, and context rail**

In `ExecutionScreen.tsx`, pass the current three columns to `ExecutionSplitPane` without changing their content or the mobile branch.

- [ ] **Step 5: Verify the splitter and execution-screen tests**

Run from `app/`:
- `npm test -- src/features/execution/__tests__/ExecutionSplitPane.test.tsx src/features/execution/__tests__/ExecutionScreen.test.tsx` — PASS.
- `npm run typecheck` — PASS.
- `npx eslint src/features/execution/ExecutionSplitPane.tsx src/features/execution/ExecutionScreen.tsx src/features/execution/__tests__/ExecutionSplitPane.test.tsx src/features/execution/__tests__/ExecutionScreen.test.tsx` — PASS.

- [ ] **Step 6: Commit only Task 1 files**

Stage only the files listed above plus the approved design note and this plan. The design and plan paths are ignored by `.gitignore`, so force-add only those two files:

```bash
git add app/src/features/execution/ExecutionSplitPane.tsx \
  app/src/features/execution/ExecutionScreen.tsx \
  app/src/features/execution/__tests__/ExecutionSplitPane.test.tsx \
  app/src/features/execution/__tests__/ExecutionScreen.test.tsx
git add -f docs/superpowers/specs/2026-12-11-work-item-execution-context-design.md \
  docs/superpowers/plans/2026-12-11-work-item-execution-context.md
git commit -m "feat: add resizable execution panels" \
  -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

### Task 2: Exposing server model price rates

**Files:**
- Modify: `src/compose/tracking/views.py`
- Modify: `app/src/api/types.ts`
- Modify: `docs/api.md`
- Test: `tests/unit/test_api.py`

**Interfaces:**
- Add optional `RunStep.pricing` metadata:

```typescript
interface ModelPricing {
  input_per_million_usd: number
  output_per_million_usd: number
  cache_read_per_million_usd: number
  cache_write_per_million_usd: number
}

interface RunStep {
  pricing?: ModelPricing | null
}
```

- Known models use the same server-side pricing source as cost estimates. Unknown models return `null`; older server responses may omit the field.

- [ ] **Step 1: Add failing API coverage**

Add a `GET /runs/{run_id}` test for `claude-sonnet-5-5` and assert per-million USD rates of input `2.00`, output `10.00`, cache-read `0.10`, and cache-write `2.50`; assert an unknown model has no rate (`null`).

- [ ] **Step 2: Run the focused API test and verify it fails**

Run from the repository root: `uv run pytest tests/unit/test_api.py -k run_step_pricing -q`

Expected: FAIL because run-step summaries do not currently include pricing metadata.

- [ ] **Step 3: Add server-sourced rates to run-step summaries**

In `tracking/views.py`, derive rates from the existing Claude pricing table used by estimates. Do not copy rate values into the API layer or infer prices from reported costs.

- [ ] **Step 4: Type and document the optional response field**

Add the optional pricing shape to the frontend `RunStep` type and document the rate units, known/unknown behavior, and compatibility with older responses in `docs/api.md`.

- [ ] **Step 5: Verify the API task**

Run:
- `uv run pytest tests/unit/test_api.py -k run_step_pricing -q` — PASS.
- `uv run pytest tests/unit/test_claude_pricing.py -q` — PASS.
- `cd app && npm run typecheck` — PASS.

- [ ] **Step 6: Commit only Task 2 files**

Stage only the files listed in Task 2. Commit as `feat: expose model pricing in run details` with the required Copilot co-author trailer.

```bash
git add src/compose/tracking/views.py app/src/api/types.ts docs/api.md tests/unit/test_api.py
git commit -m "feat: expose model pricing in run details" \
  -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

### Task 3: Showing execution details and item-wide files

**Depends on:** Task 1 and Task 2.

**Files:**
- Create: `app/src/features/execution/ExecutionDetails.tsx`
- Modify: `app/src/features/execution/ExecutionScreen.tsx`
- Modify: `app/src/features/execution/Stepper.tsx`
- Modify: `app/src/features/execution/pipeline.ts`
- Test: `app/src/features/execution/__tests__/ExecutionScreen.test.tsx`
- Test: `app/src/features/execution/__tests__/pipeline.test.ts`
- Modify: `docs/app.md`

**Interfaces:**
- `ExecutionDetails` consumes `{ run: RunDetail | undefined; cards: StepCard[]; step: StepCard | null; loading: boolean; error: unknown }`.
- With no step selected, it summarizes the selected run. With a step selected, it shows that step's executions in that run, retaining individual model/rate details when they differ.
- Pending run data shows the existing loading treatment, query failures remain visible as errors, and absent run metrics have an explicit empty state.
- `StepCard` gains workflow `name` and `description` fields; fallback display uses the step id and existing type/command context.
- The right rail order is Current branch assessment, item-wide Changed files, Activity. The central Changed files panel renders only for a selected step.

- [ ] **Step 1: Add failing pipeline and screen tests**

Update pipeline tests to verify workflow names/descriptions and fallbacks. Update execution-screen tests to assert that:
- Cards show name/description/status without model, agent, time, or cost, while stage-header totals remain.
- The bottom center details show selected-run totals by default and selected-step execution details after selecting a step, including all four token categories and the `claude-sonnet-5-5` rates (`2.00`, `10.00`, `0.10`, `2.50` per million USD); unknown rates are labeled unavailable.
- When a step has multiple executions/models, the details preserve their individual model/rate values.
- Loading, run-query error, and no-run/no-metrics states are explicit.
- The right rail shows `assets/logo.png`, `src/export.py`, and `tests/test_export.py`; with no selected step there is exactly one Changed files region, and with a step selected only that step's paths appear in the main content.
- A rail file still opens its read-only preview; item-file empty/error feedback and the mobile single-column behavior remain intact.

- [ ] **Step 2: Run the focused UI tests and verify they fail**

Run from `app/`: `npm test -- src/features/execution/__tests__/ExecutionScreen.test.tsx src/features/execution/__tests__/pipeline.test.ts`

Expected: FAIL because cards still render per-step metadata, there is no bottom details section, and the item-wide Changed files panel is not in the rail.

- [ ] **Step 3: Add step names and descriptions to the pipeline model**

In `pipeline.ts`, carry the workflow definition's optional name and description into `StepCard`, preserving id/type/command fallbacks. In `Stepper.tsx`, render concise step identity, description/context, and status; remove model, agent, duration, and cost from each step card while retaining stage-header totals.

- [ ] **Step 4: Implement the bottom execution details section**

Create `ExecutionDetails.tsx`. Show selected-run totals when there is no selected step and per-execution details for the selected step otherwise. Display model, engine, duration, reported cost, input/output/cache-read/cache-write token counts, and server-provided per-million rates where available. Keep unknown rates explicit and use existing shared panels and formatters.

- [ ] **Step 5: Place files and details in the intended panels**

In `ExecutionScreen.tsx`, place item-wide `ChangedFiles` between branch assessment and Activity in the context rail. Render the step-scoped Changed files view only when a step is selected. Place `ExecutionDetails` at the bottom of the main content. Leave `MobileExecution.tsx` unchanged.

- [ ] **Step 6: Update the shipped work-item guide**

In `docs/app.md`, describe the resizable wide-desktop outer panels, rail contents, concise step cards, selected-run/step details at the bottom of the main content, and preserved mobile layout.

- [ ] **Step 7: Verify the UI task**

Run from `app/`:
- `npm test -- src/features/execution/__tests__/ExecutionScreen.test.tsx src/features/execution/__tests__/pipeline.test.ts` — PASS.
- `npm run typecheck` — PASS.
- `npx eslint src/features/execution/ExecutionDetails.tsx src/features/execution/ExecutionScreen.tsx src/features/execution/Stepper.tsx src/features/execution/pipeline.ts src/features/execution/__tests__/ExecutionScreen.test.tsx src/features/execution/__tests__/pipeline.test.ts` — PASS.

- [ ] **Step 8: Commit only Task 3 files**

Stage only the files listed in Task 3. Commit as `feat: show run and step details in execution pane` with the required Copilot co-author trailer.

```bash
git add app/src/features/execution/ExecutionDetails.tsx \
  app/src/features/execution/ExecutionScreen.tsx \
  app/src/features/execution/Stepper.tsx app/src/features/execution/pipeline.ts \
  app/src/features/execution/__tests__/ExecutionScreen.test.tsx \
  app/src/features/execution/__tests__/pipeline.test.ts docs/app.md
git commit -m "feat: show run and step details in execution pane" \
  -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```
