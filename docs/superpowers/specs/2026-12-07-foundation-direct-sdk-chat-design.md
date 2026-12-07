# Direct SDK Foundation chat and question workspace

Date: 2026-12-07
Status: draft for approval

## Intent

Make Brainstorming and Fidelity Consolidation one shared, direct coding-agent
conversation inside Compose, not workflow runs. The person explores decisions,
answers and discusses questions, explicitly approves the transition to
consolidation, and sees the agent create or revise Foundation documents when
needed. Only feature and bug work executes workflows. Keep the existing
Foundation safeguards, shared history, and publish behavior rather than
turning the Foundation into an untracked free-form chat.

The provided screenshot and the public grill-with-ui demo informed the question
experience, not the implementation or visual styling. Compose's existing
tokens, components, session API, and project permissions remain the source of
truth.

## Goals

- One resumable, shared Foundation SDK conversation per active project session,
  for either configured coding agent: Claude through the Claude Agent SDK and
  Copilot through the Copilot Python SDK in coding-agent mode. A chapter change
  does not start a separate workflow or require a new conversation.
- Only feature and bug work starts new workflow runs. Existing Foundation runs
  remain readable as history and must not be silently lost during migration.
- Use Foundation skills to guide exploration, review, consolidation, and
  validation. The agent may write or update working Foundation documents as
  needed throughout the conversation; no compulsory brainstorm file followed
  by an all-documents regeneration phase.
- Keep an explicit, human-clicked handoff, a reviewed recap, recorded approval,
  traceable coverage of approved intent, question/approval gates, a meaningful
  PASS/FAIL verdict, and server-controlled publish, commit, and merge. Never
  publish a draft or an unapproved or failed revision.
- The Foundation workspace has a left question index (round and answered/open/
  deferred state), middle scrollable conversation with inline question cards,
  and right question-specific discussion with access to the existing Documents
  rail. Choosing an index entry scrolls to and focuses the corresponding card,
  even when the item must first be loaded from older pages.
- People can stage answers, free text, deferrals, reopens, and per-question
  discussion independently, including while Compose works. One Send delivers
  all staged actions as one ordered turn to the same SDK conversation.
  Discussion alone never answers a question.
- Retain shared updates, queued messages, Stop, retry, archive/restore, roles,
  audit, activity, cost, document diffs, and explicit error reporting.

## Non-goals

- Installing or embedding grill-with-ui or operating a second local web server
  for questions; replicating its visual-prototype generation, rating chips, or
  every interaction in its skill.
- Changing feature or bug workflow execution, or adding a native mobile client.
- Treating a model's prose as approval, making generated working documents
  available on the published branch before validation, or silently rewriting
  prior approved decisions.
- Reproducing the screenshot's colors or exact layout at widths where the
  shipped Compose application cannot fit three panes.

## Anti-goals

- A Foundation workflow hidden behind a chat UI, or separate SDK sessions that
  discard context at the handoff.
- An answer looking sent when it failed, a discussion closing a question by
  accident, or an older teammate's draft overwriting a newly answered question.
- A model marking its own documents PASS, publishing without human approval,
  dropping established foundation material during a revision, or losing queued
  actions across a server restart.
- A question in the index that cannot be found in the thread.

## Approaches

1. **Server-coordinated direct SDK sessions (chosen).** Reuse the Foundation
   session and ordered item stream as the shared record. Compose coordinates
   questions, stages, handoff, locking, SDK resume, validation, publication,
   audit and cost; skills drive the agent's work. More backend work, but
   cross-member consistency and publish gates remain enforceable.
2. **Agent-owned Foundation state.** A larger skill owns questions, phase
   changes and document decisions while the server relays messages. Fewer
   server changes initially, but weaker restart recovery, concurrency control,
   auditing and enforcement of approvals.
3. **Keep the old Foundation workflow behind a new UI (rejected).** Reuses the
   runner and validation steps, but contradicts the requirement that only
   feature and bug work use workflows.

The person selected (1), the three-pane question experience, batching staged
actions into one Send, and support for both configured agents. Preserving an
explicit handoff and existing kinds of validation is the recommended design
they accepted as the direction.

## Design

### Direct conversation and lifecycle

Build a Foundation conversation coordinator beside the existing session
service, not a workflow definition or a `Runner` run. Reuse
`foundation_sessions`/`session_items`, SSE, repository membership and audit.
Persist the configured engine, engine session ID, current chapter, turn
sequence, delivery state, per-turn usage and error, approved recap revision,
and active worktree identity in server-owned storage. Retain the consolidation
branch/worktree and repo-wide Foundation lock; never run two Foundation turns
at once. The existing engine event vocabulary should feed readable activity
and usage into the session without pretending these are workflow steps.

Start the session with the Brainstorming skill. Subsequent user messages,
question actions, and reviewer instructions resume the *same* engine session.
Use SDK-backed Claude and Copilot adapters with common send/resume/stream/
stop/result semantics. Record the session ID before acknowledging a completed
turn. On restart, reconcile accepted turns against persisted SDK events and
working-tree state before delivering the next queued turn. Replay only input
known not to have reached the engine; if a turn may have edited files but its
completion cannot be proven, show it as needing explicit reconciliation/
retry instead of automatically rerunning it and duplicating edits. If an SDK
cannot resume, fails, or the configured engine becomes unavailable, surface
that explicitly and keep the turn queued or failed for retry; never quietly
start an unrelated agent conversation.
Retain an active session's engine across chapters; changing project defaults
affects the next new session, not this one.

The server stores delivered turns and usage for project spend and audit without
inventing a Foundation workflow run. Adapt status/history/cost consumers to
understand direct Foundation sessions; old run history stays read-only. Move
CLI/API Foundation entry points to the same coordinator where applicable,
giving explicit compatibility errors for unsupported old flags; do not make
new Foundation workflow runs. Do not remove historical workflow definitions
needed to display old runs before a migration path exists. At upgrade, do not
silently convert an active old workflow run: let it finish on its recorded
definition or require an explicit stop/migration before starting direct chat.

### Questions, sends and concurrency

Extend the structured question contract to allow several independent
questions in a round, stable IDs, short titles, optional importance and
recommendation rationale, while retaining single/multiple/text choices,
`Other`, and existing approval cards. Preserve old cards in historical
sessions. The server validates structured replies; malformed blocks stay
visible as prose with a logged warning, not fake successful cards. New
questions may depend on earlier answers; do not replace old cards merely
because a new round starts. An obsolete question is clearly read-only.
Defer allows an optional exploration question to remain unresolved. A
question about an approved requirement, required document, conflict or named
approval is blocking until answered or explicitly resolved as not applicable;
deferring it cannot produce PASS. The server determines the blocking state
from recorded question/manifest metadata, not from an agent's reassuring text.

An index entry represents a persisted question, not a locally inferred
message. Show answered choice/text and who answered, open, deferred,
reopened and obsolete distinctly; group by round and mark the active
selection. Answer and defer are deliberate actions, not inferred from
discussion. Reopen preserves the previous answer and its audit trail while
marking it no longer current. A recommendation is advice, never a submitted
answer. A question-specific discussion is rendered in the right pane; its
messages are attributed, ordered in the shared project session, and sent to
the same SDK conversation. Optional "Explore deeper" requests an agent
response about that question's trade-offs in that pane, without automatically
changing its answer or introducing a second agent.

Drafts staged in the browser survive navigating between questions and reload,
and are scoped per person and project session; they are not other members'
answers. Send shows the staged count and pending state and submits a single
idempotent batch with question IDs and versions. The server checks permission,
question state, and revisions atomically before accepting the batch, appends
the actions in order, and queues one turn for delivery when the SDK is free.
If another member answered or obsoleted a staged question meanwhile, reject
the conflicting batch with an actionable explanation and preserve its drafts
for review; no partial success-shaped submission. A failed network send keeps
drafts; only a confirmed accept clears them. Queued and stopped turns remain
visible and cancellable or retriable using the existing session conventions.

Provide a question-index query with stable item IDs, positions and status
across the entire session, not just the most recent 200 items. Selecting an
older entry fetches the page containing it, then scrolls its inline card into
view, places keyboard focus on its heading, and updates the right pane. Do not
let auto-stick-to-bottom undo the navigation. Archived sessions display
their question index read-only.

### Review, handoff and document safety

The Brainstorming skill keeps a working recap of the *agreed decisions* in
server-owned session state; updating documents while talking is allowed, but
their mere existence is not approval. When the agent proposes a handoff, a
review skill checks the recap against the conversation and published
Foundation for ambiguity, missing constraints, conflicts and unanswered
blocking questions. It fixes only what it can infer; otherwise it raises a
question. When ready, Compose displays the read-only recap and **Keep
talking / Start Fidelity Consolidation**. A member's Start click records an
immutable, versioned approval snapshot with identity and time. No
`design-summary.md` is required as a draft or as the handoff transport.

On Start, the same SDK conversation continues under the consolidation skill.
It compares that approved snapshot and current working documents with the
published baseline. It may add or change only documents affected by the
conversation and sources; untouched published documents remain unchanged.
Conflicting material becomes an explicit question; inferred material is
identified for review. Existing manifest/config rules, required sections,
coverage, question and approver roles, final confirmation, and the Foundation
document diff remain applicable. Adapt the existing deterministic coverage
check to account for every approved snapshot item, rather than assuming an
approved design-summary file is the only possible input; an optional summary
export for older consumers must not create another mandatory generation phase.
When a decision changes after handoff, require renewed human confirmation of
the changed recap before a new revision can publish.

The server, not the agent, runs/records the final validation result and
controls publishing to `.compose/memory/`, commit and fast-forward merge.
The validation skill can inspect documents and report issues in the same SDK
conversation, but may not bypass deterministic checks, outstanding questions
or named approvals; a FAIL stays in the working branch with a visible fix/
retry path. Continue to show document Updating/Changed/Added states and
closing verdict in the thread, without simulating workflow stages or claiming
the work completed when validation failed.

### Compose UI and platform adaptation

On wide Electron/web screens: left grouped question index; center existing
session thread, composer, and inline cards; right context pane with Discussion
and Documents tabs. Keep the existing document viewer/diff and a resizable
pane where space permits. Reuse token-backed styles and `@/ui` controls.
At narrower desktop/web widths, collapse the index and contextual pane into
accessible selectable panels rather than clipping the chat; preserve
keyboard navigation, visible focus, live status and usable touch targets.
The under-768-px web mobile companion remains read-and-act only: do not
introduce Foundation authoring there as part of this change.

Keep the existing project Foundation route, history, New session, Stop, and
permissions. Update the in-app documentation, `docs/app.md`,
`docs/consolidation.md`, API/CLI guides, and design guidance wherever shipped
behavior changes. Preserve the user's unrelated in-progress worktree edits.
Archiving cancels queued sends and preserves the thread as history; restoring
it must not roll back documents published by a newer session. As in the
current product, the restored thread becomes active and a new chapter starts
from the current published documents. Start a fresh SDK context seeded with
that thread and current files rather than reviving a stale agent snapshot
against a different working tree. Explain this boundary in the Restore
confirmation. Direct CLI/API consolidation remains possible, but without an
approved recap it must obtain explicit human review/approval before PASS;
unattended drafting may leave a working FAIL but may not publish.

## Builder's calls

- Choose the minimal server-owned schema and migration that preserves
  historical items, stream order and exactly-once batch acceptance.
- Reuse existing engine event mappers, repository lock, publishing and
  validation helpers rather than duplicating their logic.
- Keep the question UI consistent with existing Compose design tokens;
  determine exact widths and collapse point by tested fit, not by copying
  the screenshot.
- Use a small set of targeted tests for both SDK adapters, queued/restarted
  batches, concurrent answer conflict, handoff/publish gates, old history,
  and index navigation to a paginated question.

## Verification

Test a new project and a published project: multi-question staged Send and
per-question discussion, defer/reopen, stale concurrent answers, queued and
restarted turns, two engine configurations, handoff approval, PASS and FAIL,
unchanged published documents, old run history, keyboard focus and
click-to-scroll beyond the first page. Verify no new Foundation workflow run
is created and existing feature/bug workflows still run unchanged.
