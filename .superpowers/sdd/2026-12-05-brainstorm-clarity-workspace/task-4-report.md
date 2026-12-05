# Task 4 Report: Grouped Clarity Question Cards

## Status

Implemented Task 4 in the requested worktree. The endpoint remains pending-only by
default; `include_answered=true` returns recorded history and filters obsolete
questions. The new grouped cards stage answers for one batch submission, show
answered items read-only, and notify the parent only when a pending free-text
question is explicitly selected.

## API/UI TDD evidence

Before implementation:

- API command:
  `uv run pytest tests/unit/test_api_clarity.py -k clarity_questions_can_include_answered_history -q`
  failed as expected: after answering Q-001, the opt-in endpoint returned `[]`
  instead of the recorded history.
- UI command:
  `npm --prefix app test -- src/features/project-new/__tests__/ClarityQuestionGroup.test.tsx`
  failed as expected because `ClarityQuestionGroup` did not exist and the test
  import could not be resolved.

After implementation, both suites pass (results below).

## Implementation

- Added `include_answered` handling in the Clarity service and API route. The
  normal route still returns the existing pending questions; history includes
  answered, non-obsolete questions.
- Added the React Query option and a distinct cache key for history, and made
  answer mutations invalidate both pending and history query variants.
- Added `ClarityQuestionGroup` with Markdown-rendered question/detail/answer
  content, grouped pending cards, recommendation labels, existing work/approval
  permission checks, staged choice and free-text answers, and one batch
  submission using `{ answers, by, resume: true }`.
- Added a read-only answered transcript, hidden obsolete items, and the explicit
  free-text question selection callback.
- Documented the optional query parameter in `docs/api.md`.
- Added the required API and component tests.

## Validation

- Red phase API test: failed as expected before implementation.
- Red phase UI test: failed as expected before implementation.
- `uv run pytest tests/unit/test_api_clarity.py -q` — **11 passed**.
- `npm --prefix app test -- src/features/project-new/__tests__/ClarityQuestionGroup.test.tsx`
  — **3 passed**.
- `uv run ruff check src/compose/api/app.py src/compose/clarity/service.py tests/unit/test_api_clarity.py`
  — **passed**.
- `npm --prefix app run lint -- src/api/queries.ts src/features/project-new/ClarityQuestionGroup.tsx src/features/project-new/__tests__/ClarityQuestionGroup.test.tsx`
  — **passed**.
- `npm --prefix app run typecheck` — **passed**.
- `git diff --check` — **passed**.

## Concerns

None identified. The chat composer remains outside this task; the callback
provides the selection interface for its later integration.
