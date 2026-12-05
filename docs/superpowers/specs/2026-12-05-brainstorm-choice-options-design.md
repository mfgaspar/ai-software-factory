# Structured brainstorm choices

## Intent

Make agent-proposed alternatives easy to scan and select, while preserving free-text replies and user control over sending.

## Goals and non-goals

- When the agent deliberately offers choices, render them as separate, clickable buttons.
- Clicking a choice fills the existing editable message composer; it never sends automatically.
- Keep the composer available for open-ended questions and edits, because a suggested choice may not be exact.
- Do not infer choices from ordinary prose or arbitrary lists.
- Do not change the message API or backend conversation flow.

## Constraints

Brainstorm messages currently contain plain text only. Use an explicit trailing format in agent replies: an exact `Options:` line followed by one `- choice` per line. Parse only that block, and show its choices as buttons; preserve all other reply text as ordinary message content.

Update the brainstorm agent skill to use this format only when it deliberately offers a menu. Keep the existing one-question-per-message behavior and the existing policy to offer a short menu only when the person is stuck.

## Approaches

1. Infer options from any list in a reply. This requires little prompt change but risks making explanatory lists clickable.
2. Add a dedicated structured field through the API and event pipeline. This is explicit but expands the backend contract and does not avoid the need to format agent output.
3. Use a marked trailing `Options:` block in the existing plain-text reply. **Selected:** reliable opt-in parsing without changing the API; malformed or ordinary lists remain readable prose.

## Implementation calls

- Selecting a button replaces the current composer draft with that option's text so it can be edited before sending.
- The UI hides the marked block from the prose rendering and displays it as a labeled button group.
- No choice block means the agent response is rendered normally and the free-text composer stays available.
