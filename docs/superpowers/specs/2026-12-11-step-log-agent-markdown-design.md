# Step Log Agent Markdown Design

## Intent

The Step Log currently displays agent-authored Markdown literally. In particular, Markdown
tables and emphasis in message and reasoning lines remain source text, making completed
workflow output harder to scan.

## Goals

- Render full Markdown, including tables, lists, headings, and inline formatting, for agent
  message and reasoning lines in the Step Log.
- Keep tool/action, result, system, error, plan, task, and command/file detail output in their
  existing plain-text or preformatted presentation.
- Preserve the Step Log's terminal surface, timestamps, accessible log behavior, and existing
  activity status semantics.
- Keep Markdown links non-interactive, matching the activity prose behavior already approved.
- Keep raw HTML inert and do not change run-event data or normalization.

## Non-goals

- Rendering Markdown in command output, tool inputs, result details, or other non-agent prose.
- Changing how the separate Intention Chat surface renders messages.
- Changing event schemas or the log-line model.

## Approaches

1. Render full Markdown only for agent-authored message and reasoning rows, reusing the existing
   Markdown parser and adapting its presentation for the terminal surface. Keep all operational
   and command output rows unchanged. **Selected:** this handles the screenshot's Markdown table
   without reinterpreting tool output.
2. Render inline Markdown only for agent prose. This is a smaller change, but tables and other
   block Markdown in the reported log remain literal.
3. Render all Step Log rows as Markdown. This risks changing command output and operational
   details that must stay literal.

## Design

- Route only `message` and `thinking` Terminal lines through the full Markdown renderer.
- Preserve the Terminal marker, hidden accessible kind label, timestamp, dark-surface text
  colors, and scrolling behavior.
- Keep Markdown links non-interactive and raw HTML inert.
- Leave normalized `ActivityItem` rows and all other Terminal line kinds unchanged.
- Update the shipped-behavior guide and add a focused Step Log regression test using a message
  containing inline emphasis and a Markdown table.
