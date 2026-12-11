# Step Activity and Gate Review Design

## Intent

Make workflow activity understandable to people who are not reading raw tool output, and give
reviewers enough evidence to make informed gate decisions. The work-item step log should use the
same human-readable activity presentation as Intention Chat. Both gate-review surfaces should
explain the decision's effects and expose the relevant files and any configured handoffs.

## Goals

- Replace opaque step-log labels and success output such as `Used create` and `exit 0` with
  concise, relevant descriptions and outcomes.
- Reuse Intention Chat's activity wording and presentation model while preserving source-specific
  event details and safe-output rules.
- Show relevant review documents and changed files in both the execution gate review and the
  dashboard quick review, with links that open the existing in-app file viewer.
- Explain the configured outcome of approval and rejection, and show configured handoffs when
  present.
- Include pros, cons, recipients, or follow-up work only when supported by explicit workflow or
  step evidence; never infer or fabricate them.

## Non-goals

- Changing event APIs, persisted transcripts, workflow semantics, or approval permissions.
- Exposing raw commands, search queries, or unfiltered tool output in the activity feed.
- Inventing handoffs or decision rationale when the workflow does not provide them.
- Redesigning unrelated work-item screens.

## Constraints

- Keep existing run-event and Grill-event contracts; add source adapters into a shared,
  presentation-safe activity model rather than migrating event schemas.
- Keep current responsive desktop, web, and mobile behavior and use the established tokens and
  shared UI primitives.
- Preserve visible failures, streaming updates, status, duration, and useful result details.
- The worktree already contains uncommitted changes in relevant UI and test files; integrate with
  them and do not overwrite or revert unrelated edits.

## Approaches

1. Improve the step-log and Grill parsers independently. This is the smallest structural change,
   but duplicates wording and allows the two feeds to drift.
2. Share a normalized activity model and renderer, with adapters for run events and Grill events.
   This preserves each source's event contract while making labels, outcomes, and disclosure
   behavior consistent. **Selected:** the user chose this approach because the step log should
   use the same parser/presentation as Intention Chat without an API migration.
3. Normalize all events in the server/API layer. This provides a single upstream schema but
   expands scope across backend streaming and compatibility.

## Design

- Extract reusable activity normalization/rendering from Intention Chat into a shared feature
  module. Keep small adapters for each source and preserve Intention Chat's current behavior.
- Adapt run events into readable activity entries: clear action names, relative file paths where
  available, completion/failure state, durations and relevant change counts. Put useful result
  details in a disclosure; do not show bare exit codes as the result.
- Enrich gate review context from the existing run, workflow, step messages, and changed-file
  data. Use the same review summary in the execution banner and dashboard quick dialog where the
  necessary data is available.
- List the documents/files relevant to the specific gate, with change summaries where known.
  Selecting a file opens the existing in-app file viewer. Retain the full-review link in the
  quick dialog when the available space or context is limited.
- State what each decision causes only from the workflow definition or explicit step evidence:
  next workflow action for approval, configured rejection behavior, and any configured handoff.
  Omit unavailable outcomes and handoffs rather than presenting assumptions as facts.
- Show pros and cons only if supplied as explicit review evidence; otherwise prioritize the
  step's summary, changed files, decision outcomes, and optional audit note.

## Acceptance

- The same run activity is described consistently with Intention Chat, including success,
  failure, file-change, and command-result cases.
- No UI copy exposes confusing raw labels such as `Used create` or bare `exit 0`.
- Both gate-review surfaces let reviewers open the relevant files before deciding.
- Approval, rejection, and handoff descriptions match configured evidence; unavailable facts are
  omitted.
- Existing access controls, responsive layouts, and failure handling remain intact.

## Builder calls

- Keep existing API/event contracts and introduce UI-level adapters.
- Use the established file viewer rather than adding navigation or a new file-opening mechanism.
- Do not show an empty “handoffs” section when no handoff is configured.
