# Brainstorm Session Restore — Final Review Fix Report

## Changes

- Restore now refetches the active run's detail before deciding whether to abort. It
  skips an abort if that latest status is already `completed` or `aborted`, and still
  aborts failed/running runs before waiting for a terminal status. This allows restore
  retry after an abort has succeeded but the restore request failed.
- Extracted the cycle-safe, repository-scoped restored-run traversal into
  `conversation_lineage_runs`. Both the displayed conversation and transcript fallback
  use this shared traversal.
- Added regressions for retry after a successful abort followed by failed restore, and
  for shared lineage ordering, cycle handling, and repository boundaries.

## Validation

### Backend and API tests

Command:

```text
uv run pytest tests/unit/test_runner_basic.py tests/unit/test_api_foundation.py tests/unit/test_api_brainstorm.py -q
```

Output:

```text
.......................................................                  [100%]
55 passed in 78.76s (0:01:18)
```

### Foundation UI tests

Command:

```text
npx vitest run src/features/foundation/__tests__/FoundationScreen.test.tsx --reporter=verbose
```

Output summary:

```text
Test Files  1 passed (1)
Tests       13 passed (13)
Duration    6.81s
```

The test run also emitted an MSW warning for an unmatched `GET
http://127.0.0.1:8765/repos/billing-engine-v2/foundation` in the existing
“starts a brainstorm…” test; all tests passed.

### TypeScript

Command:

```text
npm run typecheck
```

Output:

```text
npm notice run compose-build-app@0.1.0 typecheck
npm notice run tsc -b --noEmit
```

Exit code: `0`.

### ESLint

Command:

```text
npx eslint src/features/foundation/FoundationScreen.tsx src/features/foundation/__tests__/FoundationScreen.test.tsx
```

Output: no lint diagnostics; exit code `0`.

### Python lint and format

Command:

```text
uv run ruff check src/compose/runner/runner.py src/compose/tracking/views.py tests/unit/test_runner_basic.py && uv run ruff format --check src/compose/runner/runner.py src/compose/tracking/views.py tests/unit/test_runner_basic.py
```

Output:

```text
All checks passed!
3 files already formatted
```

### Diff whitespace

Command:

```text
git diff --check
```

Output: no diagnostics; exit code `0`.

## Concerns

- The Foundation UI test suite passes but retains the unmatched-MSW-request warning
  noted above; this warning is from an existing test scenario and is unrelated to the
  restore retry change.
