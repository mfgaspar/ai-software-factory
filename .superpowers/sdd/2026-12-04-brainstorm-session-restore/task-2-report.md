# Task 2: Backend Restore and Archive Orchestration

## Outcome

Implemented the protected brainstorm restore endpoint and linked continuation-run
orchestration. The implementation uses Task 1's snapshot helpers and
`Run.restored_from_run_id`; no schema changes or duplicate snapshot helpers were added.

## TDD

- Added runner, API, and history tests for branch selection, repeated independent restores,
  provider session reuse and transcript fallback, lineage message ordering, saved draft
  restoration, missing/stale snapshots, archive-before-reset/fresh-root, lock conflicts,
  failed-restore rollback, retry, and restore-source validation.
- Ran the required focused test command before implementation: **4 failed** (restore routes
  were missing and fresh-root archive behavior was absent), confirming the expected red
  state.
- Implemented the runner, API, snapshot orchestration, and history behavior; focused restore
  tests subsequently passed.

## Implementation

- Added `POST /repos/{repo}/brainstorm/restore`, requiring `Action.WORK`. It accepts only a
  completed or aborted root brainstorm from the requested repository, reserves the existing
  Foundation lock through the operation, returns a 202 run brief with warnings, and records
  an audit entry.
- Added `Runner.create_brainstorm_continuation`. It creates a new root run from saved inputs,
  links it to the exact selected run, carries its conversation turn/session state and
  `then_clarity` choice, and falls back to saved lineage transcript context with a warning
  when the provider session cannot be reused.
- Archives the displaced session before reset, restore, or a fresh root brainstorm clears or
  replaces the shared working summary. A valid snapshot is restored only against its saved
  approved base; missing, stale, and no-draft snapshots do not reuse another session's
  unapproved draft. Approved work is preserved.
- Failed restores roll the active summary files back and mark any unstarted continuation
  aborted so a retry is not blocked. Lock conflicts are refused before summary changes.
- Added lineage-aware conversation history and `restored_from_run_id` in run briefs.
- Documented restore request, response, permissions, branching, lock conflicts, and warning
  behavior; regenerated `docs/openapi.json`.
- Additional tightly related files: `src/compose/runner/steps/conversation.py` handles
  transcript-seeded prompts, and `src/compose/api/routes_foundation.py` exposes lineage in
  foundation run-history detail.

## Verification

- Required backend/API-documentation command:
  `uv run pytest tests/unit/test_api_brainstorm.py tests/unit/test_api_foundation.py tests/unit/test_runner_basic.py tests/unit/test_release_docs.py -k 'not relative_links_resolve' -q`
  — **58 passed, 1 deselected**.
- `uv run ruff check` on all modified Python files — **passed**.
- Regenerated OpenAPI with the exact command in the brief; the release-doc freshness check
  passed.
- `git diff --check` — **passed**.

## Self-review

- **Authorization and source validation:** restore requires work permission; rejects unknown,
  cross-repository, nested, and non-brainstorm sources, and accepts only completed/aborted
  roots.
- **Concurrency and recovery:** lock reservations cover archival, draft restoration, and run
  creation; conflicts leave the working summary untouched. Failures restore the prior summary
  and permit retry.
- **Draft safety:** current drafts are archived before replacement. Snapshot status and base
  digest govern restoration; missing/stale snapshots warn, active foreign drafts are cleared,
  and approved summaries are not rolled back.
- **Branch integrity:** continuation links point to the exact selected run; repeated restores
  create independent runs, and lineage history orders ancestor messages before continuation
  messages without mutating prior run records.
- **Provider fallback:** reusable sessions retain their saved turn state. When unavailable,
  transcript context seeds a fresh provider session; sessionless providers retain transcript
  context across subsequent turns.
- **Compatibility and documentation:** Task 1's interfaces are reused; API docs and checked-in
  OpenAPI are current.

## Concerns

No known implementation blockers. The unrelated pre-existing relative-link test was excluded
as directed by the task brief.

## Commit

This report is included with the task commit, `Add brainstorm session restore API`.
