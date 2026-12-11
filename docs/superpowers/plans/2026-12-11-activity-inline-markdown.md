# Activity Inline Markdown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render inline Markdown in activity prose on the work-item step log and Intention Chat without changing the compact activity layout.

**Architecture:** Reuse the existing `MarkdownInlineContent` renderer in the shared `ActivityItem`. Apply it only to descriptions, result summaries, and errors; keep labels, paths, status metadata, and command/file details in their current presentations.

**Tech Stack:** React, TypeScript, existing `MarkdownInlineContent`, Vitest.

**Spec:** [2026-12-11-activity-inline-markdown-design.md](../specs/2026-12-11-activity-inline-markdown-design.md)

## Global Constraints

- Render inline Markdown in activity descriptions, result summaries, and error messages on both surfaces.
- Keep operation labels, paths, counts, durations, and command/file output in their existing plain-text or preformatted presentation.
- Preserve compact row layout, failure/status semantics, and existing activity behavior.
- Keep links as non-interactive text, matching `MarkdownInlineContent`.
- Reuse `MarkdownInlineContent` from `app/src/ui/MarkdownContent.tsx`.
- Do not change event schemas, activity normalization, or the shared Markdown renderer.

## Review Focus

- Markdown emphasis and inline code in description, summary, and error fields render correctly on both surfaces; test in `activityModel.test.ts`.
- Markdown links remain non-interactive text; test in `activityModel.test.ts`.
- Labels, paths, status, and command details retain their plain/preformatted presentation; test in `activityModel.test.ts`.
- Failed activity remains visibly failed when its error contains Markdown; test in `activityModel.test.ts`.
- Raw HTML remains inert in rendered activity prose; test in `activityModel.test.ts`.

---

### Task 1: Render inline Markdown in activity prose

**Files:**
- Modify: `app/src/features/activity/ActivityItem.tsx`
- Test: `app/src/features/activity/__tests__/activityModel.test.ts`
- Modify: `docs/app.md`
- Modify: `design/patterns/grill.md`
- Track: `docs/superpowers/specs/2026-12-11-activity-inline-markdown-design.md`
- Track: `docs/superpowers/plans/2026-12-11-activity-inline-markdown.md`

**Interfaces:**
- Consumes: `ActivityEntry` from `activityModel.ts`; `MarkdownInlineContent` from `app/src/ui/MarkdownContent.tsx`.
- Produces: no new exported API; both `conversation` and `step-log` surfaces use the same inline prose rendering.

- [ ] **Step 1: Add failing `ActivityItem` tests** for both surfaces: inline emphasis/code in descriptions, summaries, and errors; Markdown links rendered without link navigation; raw HTML remaining inert; and command details remaining literal preformatted text.

- [ ] **Step 2: Run the focused activity tests to verify the new assertions fail.**

Run: `npm --prefix app test -- src/features/activity/__tests__/activityModel.test.ts`
Expected: the new inline-rendering assertions fail before implementation.

- [ ] **Step 3: Update `ActivityItem`** to render only `description`, `result.summary`, and `result.error` with `MarkdownInlineContent`. Keep labels, paths, status, counts, durations, and the result-details `<pre>` unchanged.

- [ ] **Step 4: Run focused tests, typecheck, and lint.**

Run: `npm --prefix app test -- src/features/activity/__tests__/activityModel.test.ts`
Expected: PASS.

Run: `npm --prefix app run typecheck`
Expected: PASS.

Run: `cd app && npm exec eslint -- src/features/activity/ActivityItem.tsx src/features/activity/__tests__/activityModel.test.ts`
Expected: PASS.

- [ ] **Step 5: Update the shipped-behavior guides** in `docs/app.md` and `design/patterns/grill.md` to state that activity prose uses inline Markdown while labels, paths, and command/file details retain their existing formats.

- [ ] **Step 6: Review whitespace and commit only this task's files.** Force-add the approved design and plan because `/docs/superpowers` is ignored; do not stage unrelated worktree changes.

```bash
git diff --check
git add app/src/features/activity/ActivityItem.tsx app/src/features/activity/__tests__/activityModel.test.ts docs/app.md design/patterns/grill.md
git add -f docs/superpowers/specs/2026-12-11-activity-inline-markdown-design.md docs/superpowers/plans/2026-12-11-activity-inline-markdown.md
git commit -m "feat: render inline markdown in activity"
```
