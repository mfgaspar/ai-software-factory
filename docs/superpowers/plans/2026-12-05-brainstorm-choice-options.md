# Structured Brainstorm Choices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render deliberately offered brainstorm choices as clickable buttons that prefill the editable composer without sending.

**Architecture:** Add an explicit trailing `Options:` block convention to the brainstorm agent skill. In the brainstorm panel, parse only that block from agent replies, render its entries as buttons, and keep the existing plain-text conversation and message flow for all other content.

**Tech Stack:** React, TypeScript, Vitest, Testing Library, Markdown skill instructions.

**Spec:** `docs/superpowers/specs/2026-12-05-brainstorm-choice-options-design.md`

## Global Constraints

- Clicking a choice fills the existing editable message composer; it never sends automatically.
- Keep the composer available for open-ended questions and edits, because a suggested choice may not be exact.
- Only parse an exact trailing `Options:` block with one `- choice` per line; do not infer choices from ordinary prose or arbitrary lists.
- Do not change the message API or backend conversation flow.
- Keep the existing one-question-per-message behavior and policy to offer a short menu only when the person is stuck.

## Review Focus

- An agent reply without a marked block stays ordinary prose, with the free-text composer available.
- A marked block renders each choice as a button and is not duplicated as raw text.
- Selecting an option changes only the composer draft; it does not send until the user submits.
- Non-agent messages, malformed blocks, and non-trailing blocks are not treated as choices.

---

### Task 1: Add explicit clickable choices to brainstorm replies

**Files:**
- Modify: `src/compose/assets/skills/clarity-brainstorm/SKILL.md`
- Modify: `app/src/features/project-new/BrainstormPanel.tsx`
- Test: `app/src/features/project-new/__tests__/ProjectNewScreen.test.tsx`

**Interfaces:**
- Consumes: `BrainstormMessage.text`, the existing `draft` state and `setDraft`, and the paused-run message composer.
- Produces: an internal parser `parseBrainstormOptions(text: string): { body: string; options: string[] }`, used only for agent messages; option buttons set the composer draft and do not call `submit`.

- [ ] **Step 1: Add integration coverage for choice parsing and selection**

Allow the `serveBrainstorm` test helper to receive alternate conversation messages. Add a test named `shows marked brainstorm options as editable message choices` with an agent reply ending in:

```text
Options:
- Internal tool
- External service
```

Assert that “Internal tool” and “External service” are separate buttons, the raw `Options:` block is not shown as prose, and the message textarea remains visible. Click “Internal tool”; assert the textarea contains that text and the request has not been sent. Append ` for staff` in the textarea, send explicitly, and assert the request contains `Internal tool for staff`. Keep the existing open-question test asserting that its composer remains available without option buttons.

Add a test named `does not treat ordinary and malformed option blocks as choices`. Include a person message ending in `Options:\n- Person suggestion`, an agent reply ending in `Options:\n- Choice A\n- Choice B\nMore explanation.`, and an agent reply ending in `Options:\n- Valid-looking entry\nnot an option`. Assert no suggested-response buttons are rendered and those messages remain visible.

- [ ] **Step 2: Run focused tests and verify the new selection test fails**

Run: `cd app && npm test -- src/features/project-new/__tests__/ProjectNewScreen.test.tsx -t "choices|conversation and sends"`

Expected: the marked-options test fails because no option buttons are rendered; the existing open-question conversation/send test passes.

- [ ] **Step 3: Define the opt-in format in the brainstorm agent skill**

In `src/compose/assets/skills/clarity-brainstorm/SKILL.md`, retain the existing menu policy and require any deliberately offered menu to be a trailing `Options:` block with one `- choice` per line. Specify that ordinary explanatory lists are not choice blocks.

- [ ] **Step 4: Parse marked blocks and render editable choice buttons**

In `BrainstormPanel.tsx`, implement `parseBrainstormOptions(text: string): { body: string; options: string[] }`. Recognize only a final exact `Options:` line followed by one or more non-empty `- choice` lines; return the original text unchanged and no options for malformed or non-trailing blocks. Apply it only to agent messages. Render valid options in an accessible group of buttons, hide the recognized block from the prose body, and set the draft to the clicked option without submitting. Keep the existing composer visible for all open-ended replies and preserve current send behavior.

- [ ] **Step 5: Run focused tests and type-check**

Run: `cd app && npm test -- src/features/project-new/__tests__/ProjectNewScreen.test.tsx -t "choices|conversation and sends"`

Expected: PASS for choice rendering, composer prefill/editing, no auto-send, ordinary open-question behavior, and rejecting person/malformed/non-trailing blocks.

Run: `cd app && npm run typecheck`

Expected: PASS with no TypeScript errors.
