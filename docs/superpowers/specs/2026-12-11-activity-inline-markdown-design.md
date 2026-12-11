# Activity Inline Markdown Design

## Intent

Make Markdown-formatted prose in activity entries easier to scan without turning the compact
activity log into a full document view. The shared activity renderer is used by both the work-item
step log and Intention Chat.

## Goals

- Render inline Markdown in activity descriptions, result summaries, and error messages on both
  surfaces.
- Keep operation labels, paths, counts, durations, and command/file output in their existing
  plain-text or preformatted presentation.
- Preserve compact row layout, failure/status semantics, and existing activity behavior.

## Non-goals

- Rendering block Markdown such as headings, lists, tables, or fenced code in activity rows.
- Making Markdown links in activity text clickable.
- Changing event schemas, activity normalization, or the shared Markdown renderer.

## Approaches

1. Use the existing `MarkdownInlineContent` for prose fields only. This supports inline formatting
   while keeping rows compact and links non-interactive. **Selected:** it fits the activity
   surface and the design system's inline-only Markdown guidance.
2. Use the full `MarkdownContent` renderer for prose fields. This supports block content, but can
   expand rows and introduces document-oriented features such as block code controls and Mermaid.
3. Render Markdown only in expanded result details. This leaves descriptions, summaries, and
   errors—the text users encounter in the activity row—unchanged.

## Design

- Render `description`, `result.summary`, and `result.error` through
  `MarkdownInlineContent`.
- Keep state labels, operation labels, paths, change counts, durations, command output, and
  change previews as they are today; command and change details remain preformatted.
- Apply the same rendering to the shared activity component in the step log and Intention Chat.
- Keep links as non-interactive text, matching `MarkdownInlineContent`.
- Add focused tests for inline formatting on both surfaces and verify labels, paths, and expanded
  command details retain their existing presentation.

## Constraints

- Reuse `MarkdownInlineContent` from `app/src/ui/MarkdownContent.tsx`.
- Follow the inline-only Markdown and typography guidance in `design/DESIGN.md`.
- Preserve the current desktop, web, and responsive mobile behavior described in `docs/app.md`.
