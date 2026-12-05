# Task 3: Run History Restore UI

## Outcome

Added the Run history restore flow using Task 2's `POST /repos/{repo}/brainstorm/restore`
contract. Restoring leaves the selected historical run intact, archives an in-progress
brainstorm before switching, and shows server-returned warnings.

## TDD

- Added focused UI tests for restoring the exact selected history entry, canceling without
  API calls, aborting a failed active run and waiting for a terminal state, displaying legacy
  snapshot warnings, and preserving the current conversation with retry after a restore
  error. The selected-run test also verifies the `restored_from_run_id` indicator and both
  messages returned for the selected branch's lineage.
- Ran the tests against the baseline after correcting the history-list selectors:
  **5 failed, 6 passed**, confirming the restore action and lineage display were missing.
- Implemented the API types, mutation, and UI; the same focused suite then passed.

## Implementation

- Added `RestoreBrainstormBody` and exposed `restored_from_run_id` on foundation run briefs.
- Added `useRestoreBrainstorm(repo)`, posting the exact selected `run_id`. On success it
  invalidates brainstorm (including its nested messages), Clarity, documents, and all
  paginated Foundation history queries. Existing history query keys remain unchanged.
- Added a confirmation dialog and restore action only for non-current historical brainstorm
  runs in `completed` or `aborted` state.
- Before restoring, aborts any current run that is not already completed or aborted—including
  failed runs—and polls the run detail until terminal. Errors keep the dialog and current
  conversation intact, and the action remains retryable.
- Shows response warnings and the selected run's lineage link. The server-provided detail
  messages are rendered in order without presenting a branch as having replaced another.

## Verification

- Baseline red: `npm test -- src/features/foundation/__tests__/FoundationScreen.test.tsx`
  — **5 failed, 6 passed**.
- Required focused UI suite:
  `npm test -- src/features/foundation/__tests__/FoundationScreen.test.tsx`
  — **11 passed**.
- `npm run typecheck` — passed.
- `npx eslint src/api/types.ts src/api/queries.ts src/features/foundation/FoundationScreen.tsx src/features/foundation/__tests__/FoundationScreen.test.tsx`
  — passed.
- `git diff --check` — passed.

## Self-review

- Restore submits the ID of the selected history detail, not a current/latest run identifier.
- Restore and abort failures do not clear local conversation state or close the confirmation;
  success invalidates the affected queries.
- Failed active runs are aborted, and restore is not sent until a subsequent run-detail read
  reports `completed` or `aborted`.
- Canceling the confirmation makes neither request. Server warnings are displayed as status
  text; mutation errors are displayed in the dialog and permit retry.
- Branch lineage is identified using the backend's `restored_from_run_id` and lineage-aware
  `messages` response; prior run records are not modified by the UI.

## Concerns

No known implementation blockers. Installing the existing app dependencies for validation
reported 17 npm audit advisories (13 moderate, 3 high, 1 critical); no dependency manifests
were changed.

## Commit

`Add brainstorm restore history UI`

## Round 1 Review Fix

- **[P2] Failed runs can block restoration indefinitely:** restore orchestration now treats
  `failed` as terminal alongside `completed` and `aborted`, matching the shared run-status
  contract. Added `restores the selected run when abort leaves the current run failed`, which
  verifies the exact selected run is restored after the post-abort run detail remains failed.
- **[P3] Confirmation copy omitted the effect of restoring:** the dialog now explicitly says
  that the current session will be saved to history and the selected conversation will become
  active. The cancellation test asserts both statements.

### Round 1 Verification

- Covering regression test:
  `npm test -- src/features/foundation/__tests__/FoundationScreen.test.tsx -t 'restores the selected run when abort leaves the current run failed' --reporter=dot`
  — **1 passed, 11 skipped (12)**.
- Full focused suite:
  `npm test -- src/features/foundation/__tests__/FoundationScreen.test.tsx`
  — **12 passed**.
- `npm run typecheck` — passed.
- `npx eslint src/features/foundation/FoundationScreen.tsx src/features/foundation/__tests__/FoundationScreen.test.tsx`
  — passed.
