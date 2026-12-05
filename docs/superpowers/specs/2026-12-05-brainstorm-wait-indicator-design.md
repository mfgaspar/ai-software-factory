# Brainstorm agent wait indicator

## Intent

Make it clear that the brainstorm agent is working after a message is accepted and while the user waits for its reply.

## Goals and non-goals

- Show an animated spinner beside the existing “ARCHITECT AGENT is typing…” line for the duration of an active run.
- Keep the Send button’s existing loading indicator for the message request.
- Do not change message delivery, run status handling, or other panels.

## Constraints

Use the existing shared Spinner and the panel’s existing active-run status check. Keep the spinner decorative to assistive technology because the surrounding typing line already announces the state.

## Approaches

1. Add a small spinner beside the existing typing line. This is the smallest change and keeps the current status wording. **Selected:** clear feedback throughout the active run without changing the rest of the interaction.
2. Replace the line with a more prominent loading treatment. This is more noticeable but is a larger visual change and risks duplicating status information.

## Implementation and verification

Update the typing line in `BrainstormPanel` and add a focused test that verifies the indicator appears while a run is active and disappears when it is not. Preserve all existing send behavior.
