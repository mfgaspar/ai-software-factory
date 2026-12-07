# Direct SDK Foundation Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Brainstorming and Fidelity Consolidation workflow runs with one shared Claude/Copilot SDK Foundation chat and a navigable, staged question workspace.

**Architecture:** Compose owns the persistent conversation, question ledger, approval snapshot and publication gates. Engine adapters stream SDK turns into existing session items; skills guide the agent, but the server enforces exactly-once sends and the same Foundation validation and merge safeguards. Feature/bug workflows continue through `Runner`.

**Tech Stack:** Python 3.11+, FastAPI, SQLite/Pydantic, Claude Agent SDK, Copilot Python SDK, React/TypeScript, TanStack Query, Radix UI, pytest, Vitest/Testing Library, Playwright.

**Spec:** [Direct SDK Foundation chat design](../specs/2026-12-07-foundation-direct-sdk-chat-design.md)

## Global Constraints

- Only feature and bug work may start new workflow runs; historical Foundation runs remain readable.
- A member explicitly approves the reviewed handoff; unresolved blocking requirements, conflicts, required documents or named approvals prevent PASS.
- Working files may change incrementally; only server-controlled validation and an unchanged fingerprint permit publication and fast-forward merge.
- Questions and discussions share one project session, but staged drafts are scoped per person and session.
- Use `design/DESIGN.md`, `docs/app.md`, token-backed `app/src/styles/` and `@/ui`; under 768 px remains a read-and-act web companion, not Foundation authoring.
- Preserve unrelated dirty worktree edits, CLI history and existing feature/bug behavior.

## Review Focus

- A crash after an SDK tool edited a document but before completion must leave the turn needing reconciliation, not replay edits automatically (Task 2).
- A second member answering a question before a staged batch arrives must yield 409 without losing the sender's drafts (Tasks 3, 6).
- A required conflict or named approval deferred by a person must still prevent PASS (Task 5).
- Selecting a question outside the latest 200 items must load its page, scroll to it and focus its heading (Task 6).
- Restoring an old session after a newer publication must preserve current published files and start fresh agent context (Tasks 2, 6).

---

## File responsibilities and boundaries

- `src/compose/engines/copilot/sdk.py`: SDK-backed `EngineRun` using the existing event/result vocabulary; `copilot/adapter.py` selects CLI for workflows and SDK for Foundation. `claude/adapter.py` already supports SDK.
- `src/compose/core/migrations/sqlite/0016_foundation_chat.sql`, `src/compose/session/models.py`, `src/compose/session/store.py`: persisted engine identity, turn journal, approval snapshot and atomic idempotent batch storage.
- `src/compose/session/coordinator.py`: one SDK turn at a time, persisted resume/recovery, event mapping and worktree/lock ownership. `session/delivery.py` routes new sessions here while preserving historical run handling.
- `src/compose/session/questions.py`, `session/blocks.py`, `api/routes_session.py`: stable question metadata, discussion and staged batch API; existing page and SSE remain the transport.
- `src/compose/session/foundation.py`: skill-driven review, explicit handoff, incremental document work, checks and publication; extract only needed run-free helpers from `runner/steps/consolidation.py`.
- `app/src/features/session/QuestionIndex.tsx`, `QuestionDiscussion.tsx`, `StagedSend.tsx`: navigation, per-question context and staged batch control. `QuestionCard.tsx`, `SessionThread.tsx`, `SessionWorkspace.tsx`, `FoundationSplitPane.tsx`, `SessionHistory.tsx`, `api.ts` and `app/src/api/types.ts` integrate them.
- `src/compose/assets/skills/consolidation-brainstorming/SKILL.md`, `consolidation-brainstorming-review/SKILL.md`, `consolidation/SKILL.md`, `consolidation-validate/SKILL.md`: direct-chat, incremental-document and validation instructions; no mandatory draft/apply workflow phases.
- `src/compose/api/app.py`, `src/compose/cli/brainstorming.py`, `src/compose/cli/consolidation.py`, `src/compose/api/routes_foundation.py`, `src/compose/tracking/views.py`: direct Foundation entry points, history, status and spend; keep the old run reader.

### Task 1: SDK transport for both agents

**Files:** Create `src/compose/engines/copilot/sdk.py`; modify `src/compose/engines/copilot/adapter.py`, `src/compose/engines/copilot/mapping.py`, `pyproject.toml`, `uv.lock`; test `tests/unit/test_copilot_engine.py`, `tests/unit/test_claude_adapter.py`.

**Interfaces:** `CopilotEngine.start(task: EngineTask, cwd: Path, options: EngineOptions) -> EngineRun` accepts `engine_options.transport = "sdk"` while default CLI behavior remains; `EngineResult.session_id` is the resumable SDK ID. The Foundation coordinator requests `transport: sdk` for both engines.

- [ ] **Step 1: Write failing tests** asserting Copilot `sdk` selects an SDK run, maps streamed reply/tool/usage/error and returns the SDK session ID; default Copilot remains CLI; Claude `sdk` resumes via `EngineOptions.resume_session`.
- [ ] **Step 2: Run** `uv run pytest tests/unit/test_copilot_engine.py tests/unit/test_claude_adapter.py -q` and verify the new SDK-selection test fails.
- [ ] **Step 3: Implement** the Python Copilot SDK adapter with `CopilotClient(mode="coding-agent")`, session create/resume, event subscription, bounded stop and cleanup; add `microsoft-copilot-sdk` to the project dependencies and lock it. Reuse existing mapping conventions, never silently fall back to CLI.
- [ ] **Step 4: Run** the two test modules plus `uv run ruff check src/compose/engines/copilot tests/unit/test_copilot_engine.py`.
- [ ] **Step 5: Commit** only these files and tests with the repository's commit style.

### Task 2: Durable direct conversation

**Files:** Create `src/compose/core/migrations/sqlite/0016_foundation_chat.sql`, `src/compose/session/coordinator.py`; modify `src/compose/session/models.py`, `store.py`, `state.py`, `delivery.py`, `src/compose/api/app.py`; test `tests/unit/test_session_store.py`, `tests/unit/test_api_session_messages.py`, create `tests/unit/test_session_coordinator.py`.

**Interfaces:** `FoundationCoordinator.send(session: FoundationSession, text: str, *, key: str, by: str | None) -> FoundationTurn` atomically accepts a turn; `FoundationCoordinator.resume(turn: FoundationTurn) -> None` runs an SDK turn in the consolidation worktree; `FoundationCoordinator.recover(session: FoundationSession) -> None` reconciles SDK events before delivering more. Persist turn state `queued | running | completed | failed | needs_reconciliation` and engine/session IDs without creating `Run`.

- [ ] **Step 1: Write failing tests** for one active turn per repo, resume of the same SDK ID across Brainstorming and consolidation, queued FIFO send, idempotent `key`, stop/retry, and an ambiguous edited-but-unrecorded turn becoming `needs_reconciliation`; restoring a past thread after newer publication must not replace published files.
- [ ] **Step 2: Run** `uv run pytest tests/unit/test_session_coordinator.py tests/unit/test_session_store.py tests/unit/test_api_session_messages.py -q` and confirm new cases fail.
- [ ] **Step 3: Implement** the migration, turn journal, repo lock and SDK event-to-session bridge; route new sessions through the coordinator and leave recorded old runs on their existing reader/execution path. Store outcome/usage before acknowledging a turn. Retry only when reconciliation proves the engine never received it; otherwise require explicit operator action.
- [ ] **Step 4: Run** those tests and `uv run ruff check src/compose/session src/compose/api/app.py`.
- [ ] **Step 5: Commit** only the migration, coordinator, integrations and tests.

### Task 3: Stable questions and atomic staged batches

**Files:** Create `src/compose/session/questions.py`; modify `src/compose/session/blocks.py`, `models.py`, `store.py`, `src/compose/api/routes_session.py`; test `tests/unit/test_session_blocks.py`, `tests/unit/test_api_session_questions.py`, `tests/unit/test_api_session_messages.py`.

**Interfaces:** `POST /repos/{repo}/session/sends` takes `{key, actions:[{kind, question_id?, expected_version?, values?, other?, text?}]}` for `answer | defer | reopen | discuss | message | explore`; returns `{turn_id, items}` or 409. `GET /repos/{repo}/session/questions` returns stable `{id, seq, round, status, title, version}` across all pages. Keep old question items readable; new cards add `round`, `title`, `blocking`, `recommended_reason` and `status`.

- [ ] **Step 1: Write failing tests** for multi-question rounds, per-question discussion not answering, optional versus blocking defer, reopen preserving answer history, invalid options and missing permissions, replayed batch key returning the original acceptance, stale-version 409 with no partial updates, and index coverage beyond 200 items.
- [ ] **Step 2: Run** `uv run pytest tests/unit/test_session_blocks.py tests/unit/test_api_session_questions.py tests/unit/test_api_session_messages.py -q` and confirm the new cases fail.
- [ ] **Step 3: Implement** parsing and a transactional batch that validates every action and question revision before inserting one queued turn and its attributed session items; update SSE state on accepted actions. Keep legacy per-card answer endpoints for historical clients only or adapt them to the same coordinator.
- [ ] **Step 4: Run** the targeted tests and `uv run ruff check src/compose/session src/compose/api/routes_session.py`.
- [ ] **Step 5: Commit** only the questions/batch/API files and tests.

### Task 4: Human handoff and incremental Foundation skills

**Files:** Create `src/compose/session/foundation.py`; modify `src/compose/api/routes_session.py`, `src/compose/assets/skills/consolidation-brainstorming/SKILL.md`, `consolidation-brainstorming-review/SKILL.md`, `consolidation/SKILL.md`; test `tests/unit/test_api_session_handoff.py`, `tests/unit/test_session_context.py`, create `tests/unit/test_session_foundation.py`.

**Interfaces:** `FoundationService.propose_handoff(session: FoundationSession, recap: str) -> SessionItem` calls the review skill, checks blocking questions and creates a reviewed card; `FoundationService.decide_handoff(item: SessionItem, choice: Literal["start","keep_talking"], by: str) -> None` records immutable revision/approver and resumes the same SDK session with consolidation guidance. No summary file is required for the handoff.

- [ ] **Step 1: Write failing tests** for reviewer finding a missing decision, Keep talking, member-approved Start snapshot, unapproved handoff refusal, unchanged SDK ID across chapters and changed recap requiring reapproval.
- [ ] **Step 2: Run** `uv run pytest tests/unit/test_api_session_handoff.py tests/unit/test_session_foundation.py tests/unit/test_session_context.py -q` and confirm new cases fail.
- [ ] **Step 3: Implement** recap/snapshot and skill changes: one conversation with structured questions and incremental document edits; no mandatory `design-summary.md`, `draft`/`apply` split or model-authored approval.
- [ ] **Step 4: Run** the targeted tests and `uv run ruff check src/compose/session/foundation.py src/compose/api/routes_session.py`.
- [ ] **Step 5: Commit** only the Foundation service, skills and tests.

### Task 5: Enforced validation, publication and compatibility

**Files:** Modify `src/compose/session/foundation.py`, `src/compose/consolidation/coverage.py`, `src/compose/consolidation/service.py`, `src/compose/runner/steps/consolidation.py`, `src/compose/api/app.py`, `src/compose/api/routes_foundation.py`, `src/compose/cli/brainstorming.py`, `src/compose/cli/consolidation.py`, `src/compose/tracking/views.py`, `src/compose/assets/skills/consolidation-validate/SKILL.md`; test `tests/unit/test_consolidation_coverage.py`, `tests/unit/test_api_consolidation.py`, `tests/unit/test_api_foundation.py`, `tests/unit/test_cli_consolidation.py`, `tests/unit/test_api_session.py`.

**Interfaces:** `FoundationService.validate_and_publish(session: FoundationSession) -> Literal["PASS","FAIL"]` uses existing manifest, question, coverage, publisher, fingerprint, commit and merge helpers; `coverage.design_problems(...)` accepts an approved snapshot as an alternate source of stable items without weakening legacy run checks. Existing work-item `Runner` APIs remain unchanged.

- [ ] **Step 1: Write failing tests** for an optional deferred question versus a blocking deferred conflict/approval, uncovered approved item, failed model validation, stale fingerprint, changed/added versus untouched published documents, old run history, direct CLI/API entry and no newly created Foundation run. Assert generic `POST /runs` rejects a new Foundation workflow while feature and bug workflow execution still starts a `Run`.
- [ ] **Step 2: Run** `uv run pytest tests/unit/test_consolidation_coverage.py tests/unit/test_api_consolidation.py tests/unit/test_api_foundation.py tests/unit/test_cli_consolidation.py tests/unit/test_api_session.py -q` and confirm new cases fail.
- [ ] **Step 3: Extract and reuse** run-free validation/publish primitives; make PASS depend on immutable approved snapshot coverage and all required gates; record verdict and project spend from direct turns. Adapt CLI/API Foundation entry points while preserving historical runs and explicitly refusing unsupported legacy flags. Preserve the existing modified `consolidation/workflow.yml` for historical reads, not for new Foundation work.
- [ ] **Step 4: Run** the five test modules and `uv run ruff check src/compose/consolidation src/compose/session src/compose/api src/compose/cli`.
- [ ] **Step 5: Commit** only validation/compatibility files and tests, without staging any pre-existing changes.

### Task 6: Question workspace and staged sending

**Files:** Create `app/src/features/session/QuestionIndex.tsx`, `QuestionDiscussion.tsx`, `StagedSend.tsx`; modify `app/src/features/session/QuestionCard.tsx`, `SessionThread.tsx`, `SessionWorkspace.tsx`, `SessionHistory.tsx`, `api.ts`, `app/src/features/foundation/FoundationSplitPane.tsx`, `app/src/api/types.ts`; test `app/src/features/session/__tests__/QuestionCard.test.tsx`, `SessionThread.test.tsx`, `SessionWorkspace.test.tsx`, `api.test.tsx`.

**Interfaces:** `useQuestionIndex(repo: string)` reads `/session/questions`; `useSendStaged(repo: string)` posts one idempotent batch. `SessionThread` accepts `focusQuestionId?: string | null` and `onQuestionFocus?: (id: string) => void`; load-by-seq fills missing pages before focus and suppresses auto-bottom. Drafts are keyed by server/project/session/person in browser storage.

- [ ] **Step 1: Write failing component/API tests** for staged answer+discussion sent together, discussion-only leaving open, defer/reopen, stale 409 preserving drafts, reload persistence, answered/open index, cross-page click-to-scroll/focus, read-only archived questions, narrow reflow and Restore confirmation.
- [ ] **Step 2: Run** `cd app && npm test -- src/features/session/__tests__/QuestionCard.test.tsx src/features/session/__tests__/SessionThread.test.tsx src/features/session/__tests__/SessionWorkspace.test.tsx src/features/session/__tests__/api.test.tsx` and confirm new cases fail.
- [ ] **Step 3: Implement** the wide left index / center thread / right Discussion-Documents tabs, with accessible narrow panels and existing tokens and shared controls; preserve document diffs, header, composer and stream behavior. Clear drafts only on confirmed send; show errors through existing notifications.
- [ ] **Step 4: Run** the same tests and `cd app && npm run typecheck && npm run lint`.
- [ ] **Step 5: Commit** only session/UI files and tests.

### Task 7: End-to-end behavior and shipped documentation

**Files:** Modify `app/e2e/smoke.spec.ts`, `docs/app.md`, `docs/consolidation.md`, `docs/api.md`, `docs/cli.md`, `design/DESIGN.md`, `app/src/features/documentation/content.tsx`; modify related tests only where behavior changes.

**Interfaces:** The app and CLI expose the approved direct-chat behavior, legacy Foundation history stays readable, and documentation describes actual desktop, web and under-768-px support.

- [ ] **Step 1: Write a failing e2e smoke** for new direct Foundation chat, staged Send, a question jump, handoff, published or failed verdict and absence of a new Foundation workflow run; retain feature/bug workflow smoke.
- [ ] **Step 2: Run** `cd app && npm run test:e2e -- --grep 'foundation:'` and confirm its new assertions fail.
- [ ] **Step 3: Update** app handbook, platform/design/CLI/API guides and relevant existing tests to match shipped direct SDK sessions, staged questions, approval/validation, and historical run behavior.
- [ ] **Step 4: Run** targeted backend and frontend suites, `cd app && npm run build`, `cd app && npm run test:e2e -- --grep 'foundation:'`, and `git diff --check`; resolve regressions caused by this change.
- [ ] **Step 5: Commit** only documentation and integration tests; perform a final scoped check that no new Foundation workflow starts and pre-existing unrelated edits remain intact.

## Execution handoff

Review the spec and this plan before implementation. This is one integrated project: the SDK adapter, shared turn store, gates and UI depend on the interfaces above, so complete tasks in order. Prefer native execution with a focused final review over per-task agent turnover; do not skip the final validation or review.
