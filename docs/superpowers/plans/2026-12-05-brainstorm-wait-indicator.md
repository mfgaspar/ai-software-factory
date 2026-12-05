# Brainstorm Agent Wait Indicator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show an animated spinner beside the brainstorm agent’s typing line while its run is active.

**Architecture:** Reuse the shared `Spinner` in `BrainstormPanel`, governed by the panel’s existing active-run check. Extend the existing project-new tests to cover active and paused run states.

**Tech Stack:** React, TypeScript, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-05-brainstorm-wait-indicator-design.md`

## Global Constraints

- Use the existing shared Spinner and the panel’s existing active-run status check.
- Keep the spinner decorative to assistive technology because the surrounding typing line already announces the state.
- Keep the Send button’s existing loading indicator for the message request.
- Do not change message delivery, run status handling, or other panels.

## Review Focus

- Active run: the spinner appears alongside the existing typing line.
- Paused run: the spinner is absent.
- Assistive technology: the spinner remains decorative and the existing status text remains available.

---

### Task 1: Add active-run feedback to the brainstorm panel

**Files:**
- Modify: `app/src/features/project-new/BrainstormPanel.tsx`
- Test: `app/src/features/project-new/__tests__/ProjectNewScreen.test.tsx`

**Interfaces:**
- Consumes: the shared `Spinner` exported from `@/ui`; existing `isRunning(run?.status)` check.
- Produces: no new public interface; an `aria-hidden` spinner appears in the conversation only while the run is active.

- [ ] **Step 1: Add focused active and paused state assertions**

Update the test helper `serveBrainstorm` to accept a `BrainstormStatus`, defaulting to the existing paused fixture. Add a test named `shows a spinner while the brainstorm agent is replying` that supplies a running status and asserts the typing text and a decorative animated spinner are present inside the conversation. In the existing paused-conversation test, assert that no animated spinner is present.

- [ ] **Step 2: Run the focused tests and verify the new active-state assertion fails**

Run: `cd app && npm test -- src/features/project-new/__tests__/ProjectNewScreen.test.tsx -t "spinner|conversation and sends"`

Expected: the new active-run spinner assertion fails because the panel does not render a spinner beside the typing line; paused-state behavior remains passing.

- [ ] **Step 3: Render the shared Spinner beside the typing line**

In `BrainstormPanel.tsx`, add the existing shared `Spinner` to the UI imports and render it beside “ARCHITECT AGENT is typing…” inside the current `isRunning(run?.status)` branch. Keep the spinner decorative and retain the current live status text and send-button loading behavior.

- [ ] **Step 4: Run the focused tests and type-check**

Run: `cd app && npm test -- src/features/project-new/__tests__/ProjectNewScreen.test.tsx -t "spinner|conversation and sends"`

Expected: PASS for active spinner visibility, paused spinner absence, and existing conversation/send behavior.

Run: `cd app && npm run typecheck`

Expected: PASS with no TypeScript errors.
