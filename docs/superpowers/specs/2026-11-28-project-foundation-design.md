# Project Foundation: current documents and run history

## Intent

Brainstorm and Clarity belong to the project, not to individual features. A team revisits
them when the project's direction or rules change, then builds many features on the
published foundation. Someone returning to an existing project should be able to read
that foundation and see how it was reached without restarting project setup.

Compose already stores Brainstorm and Clarity runs at the repository level. Feature
builds use the published memory on the default branch and already enforce the
[Clarity preflight rules](../../clarity.md#compose-build). The app exposes the current
Brainstorm and Clarity state mainly in the [project setup flow](../../app.md#screens).
This change makes that information accessible after setup without changing who owns it.

## Approaches

1. **Current documents and run history (selected).** Show the documents the team can
   read today, plus earlier Brainstorm conversations and Clarity run details. This
   answers what the project is building on and how the team got there.
2. **Also show document revisions and diffs.** This would answer what text changed
   between approvals. It needs a reliable mapping from published revisions to Git
   commits, because failed, paused, and unmerged runs are not published revisions.
   Defer this until users need to compare old documents.

## First version

- **Current documents:** From an existing project in Desktop or Web, read the current
  Brainstorm summary and Clarity documents. Label working material separately from the
  published foundation on the default branch. An approved summary or a Clarity PASS
  pending merge is not a new published foundation.
- **Run history:** List the project's Brainstorm and Clarity runs, including validation
  runs, newest first. Show when each ran, its status, and its verdict when recorded for
  that run. Open the saved conversation for a Brainstorm run or the recorded steps for
  a Clarity run. Include runs from CLI, Desktop, and Web when they use the same store;
  don't show feature builds in this history.
- **Read-only:** Keep edits, answers, approvals, and merges in the existing flows. Do
  not change the work-item queue, feature preflight, or versioning. The exact navigation
  and presentation can be decided during implementation planning.

## Constraints and acceptance

- Read existing repository documents and run records through the server. Limit reads
  to the selected project's foundation documents and runs, with the same project access
  rules as other views. Do not copy documents or introduce a second run store.
- Verify with Todo Lite by starting Brainstorm and Clarity from each client: CLI,
  Desktop, and Web. For the same project and store, all three follow the same approval,
  validation, and merge rules. Desktop and Web show the same saved conversation,
  documents, and run details for each run, regardless of which client started it.
  CLI prompts and app controls can differ; the project state and history must not.
- If an updated foundation has not merged, the app still identifies the published
  version that builds see. If nothing is published yet or a history record lacks
  saved details, the app says so rather than substituting another run or revision.
