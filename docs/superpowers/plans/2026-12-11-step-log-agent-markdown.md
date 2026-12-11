# Step Log Agent Markdown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render full Markdown in agent messages and reasoning shown in the execution Step Log without reinterpreting operational or command output.

**Architecture:** Add an opt-in Markdown line-kind setting to the shared `Terminal`, and have `StepLog` enable it only for `message` and `thinking` lines. Reuse the full shared Markdown parser with inert links and terminal foreground styling; preserve all other line rendering.

**Tech Stack:** React, TypeScript, ReactMarkdown, remark-gfm, Vitest, Testing Library.

**Spec:** [2026-12-11-step-log-agent-markdown-design.md](../specs/2026-12-11-step-log-agent-markdown-design.md)

## Global Constraints

- Render full Markdown, including tables, lists, headings, and inline formatting, for agent message and reasoning lines in the Step Log.
- Keep tool/action, result, system, error, plan, task, and command/file detail output in their existing plain-text or preformatted presentation.
- Preserve the Step Log's terminal surface, timestamps, accessible log behavior, and existing activity status semantics.
- Keep Markdown links non-interactive, matching the activity prose behavior already approved.
- Keep raw HTML inert and do not change run-event data or normalization.

## Review Focus

- GFM tables and inline emphasis in agent messages render as Markdown; assert `<strong>` and a table in `StepLog.test.tsx`.
- Inline Markdown in reasoning lines renders as Markdown; assert the reasoning text is `<strong>` in `StepLog.test.tsx`.
- Links in rendered agent prose remain non-interactive; assert link text exists and no `<a>` is rendered in `StepLog.test.tsx`.
- Raw HTML in agent prose does not create DOM elements; assert no `<img>` is rendered in `StepLog.test.tsx`.
- Non-agent lines remain literal and the message/reasoning labels and timestamps remain available; assert literal Markdown markers, hidden kind labels, and a formatted timestamp in `StepLog.test.tsx`.

---

### Task 1: Render Markdown in Step Log agent prose

**Files:**
- Modify: `app/src/ui/MarkdownContent.tsx`
- Modify: `app/src/ui/Terminal.tsx`
- Modify: `app/src/features/execution/StepLog.tsx`
- Test: `app/src/features/execution/__tests__/StepLog.test.tsx`
- Modify: `docs/app.md`
- Track: `docs/superpowers/specs/2026-12-11-step-log-agent-markdown-design.md`
- Track: `docs/superpowers/plans/2026-12-11-step-log-agent-markdown.md`

**Interfaces:**
- Consumes: `TerminalLine` and `TerminalLineKind` from `app/src/ui/Terminal.tsx`; `StepCard` and `RunEvent` from the existing execution and API models.
- Produces: `Terminal` accepts optional `markdownKinds?: readonly TerminalLineKind[]`; `MarkdownContent` accepts optional `linkBehavior?: 'interactive' | 'text'`, defaulting to `'interactive'`; `StepLog` opts in only for `['message', 'thinking']` and uses `linkBehavior="text"`.

- [ ] **Step 1: Add the failing `renders Markdown only for agent message and reasoning lines` test** in `StepLog.test.tsx`. Render the real `StepLog` with a `message` event containing `Updated **Edge cases**.\n\n| Area | Status |\n| --- | --- |\n| Scope | Clear |\n\n[Guide](https://example.test) <img src=x onerror=alert(1)>`, a `thinking` event containing `**Reasoning** summary`, and a `notice` event whose label is `**Plain notice**`. Assert `Edge cases` and `Reasoning` are `<strong>`, a table is rendered, `Guide` is present without an `<a>`, no `<img>` is rendered, the notice retains literal `**Plain notice**`, `Agent:` and `Reasoning:` accessible labels remain, and a timestamp remains visible. Build the `StepCard` from one existing `fixtures.runCompleted.steps` entry so the event `exec_id` is an actual Step Log execution.

- [ ] **Step 2: Run the focused test and verify it fails** because the current Terminal renderer displays all event text literally.

Run: `npm --prefix app test -- src/features/execution/__tests__/StepLog.test.tsx`
Expected: FAIL on the Markdown structure assertions before implementation.

- [ ] **Step 3: Add the inert-link option to `MarkdownContent`** in `app/src/ui/MarkdownContent.tsx`. Preserve the existing interactive-link default and use text-only link rendering when `linkBehavior` is `'text'`.

- [ ] **Step 4: Add opt-in Markdown line kinds to `Terminal`** in `app/src/ui/Terminal.tsx`. Render selected kinds with `MarkdownContent`, preserving the existing marker, hidden kind label, timestamp, terminal foreground, and default rendering for unselected kinds.

- [ ] **Step 5: Opt Step Log into Markdown for agent prose only** in `app/src/features/execution/StepLog.tsx`, passing `['message', 'thinking']` and text-only links.

- [ ] **Step 6: Run focused tests, typecheck, and lint.**

Run: `npm --prefix app test -- src/features/execution/__tests__/StepLog.test.tsx src/ui/__tests__/Terminal.test.tsx`
Expected: PASS.

Run: `npm --prefix app run typecheck`
Expected: PASS.

Run: `cd app && npm exec eslint -- src/ui/MarkdownContent.tsx src/ui/Terminal.tsx src/features/execution/StepLog.tsx src/features/execution/__tests__/StepLog.test.tsx`
Expected: PASS.

- [ ] **Step 7: Update `docs/app.md`** to distinguish full Markdown in Step Log agent messages/reasoning from plain operational lines and preformatted command/file details.

- [ ] **Step 8: Check whitespace and commit only Task 1 files, including the approved design and plan.**

```bash
git diff --check
git add app/src/ui/MarkdownContent.tsx app/src/ui/Terminal.tsx app/src/features/execution/StepLog.tsx app/src/features/execution/__tests__/StepLog.test.tsx docs/app.md
git add -f docs/superpowers/specs/2026-12-11-step-log-agent-markdown-design.md docs/superpowers/plans/2026-12-11-step-log-agent-markdown.md
git commit -m "feat: render markdown in step log prose" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```
