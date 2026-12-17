# Intention Foundation and agent conversation patterns

Detailed interaction rules for the Intention Foundation Grill and agent conversations. The shared
rules, tokens and components are in [DESIGN.md](../DESIGN.md); the shipped behavior is described
once, here, and `docs/app.md` links to this file instead of repeating it.

- In agent conversations, align user messages right and agent messages left, constrain bubbles
  to readable line lengths, and keep speaker labels visible. Render tool activity and errors as
  separate status/alert items rather than message bubbles; group activity chronologically by
  turn, automatically expand the newest group and collapse the previously open group. Collapse
  the open group when the agent replies; later activity opens its group again. Keep earlier groups
  to concise summaries. Update each running operation in place and retain
  completed details. Use the shared human-readable activity labels; show relative paths and
  durations where available, and keep only generic elapsed Working time. Keep result summaries
  concise and put bounded command or file-change result details in an expandable disclosure;
  retain failed-step errors. Render activity descriptions, summaries, and errors with inline
  Markdown; keep labels, paths, counts, durations, and command/file details in their existing
  formats. Never expose command text, search queries, or internal reasoning.
  Coalesce native progress events to the latest plain-text status per turn, separate
  from operation counts; newer progress reopens its group and an assistant reply collapses it.
  Provider coverage differs: Claude can report generic thinking and skill-tool use, while Copilot
  can also report bounded intent and named skill events. Show only fixed Thinking, bounded intent,
  or validated skill names; never show reasoning text, skill content or paths, commands, tool
  output, or search text. While an agent turn is queued or running, the Send action becomes a
  progress-indicating Stop action. Keep the conversation log accessible and keyboard-scrollable.
- In Intention Foundation, keep the conversation and document list available together on desktop
  and web; open a selected document in the shared right-side Sheet. On mobile, prioritize the
  conversation and shared Grill composer, and put the document list behind a collapsed,
  bounded disclosure. Render structured agent questions as accessible typed cards, but keep the
  composer available as a free-text answer path; surface a trailing plain-text question as a
  card if the agent omits the structured format, converting clear “A, or B?” alternatives into
  clickable choices. Render Markdown in card questions and explanations and inline formatting
  in choice labels. Use accessible radio and checkbox controls for single- and multi-select cards,
  respectively, with an optional notes field and an explicit Send answer action on each card.
  After a successful submission, disable that card to prevent duplicate answers; if sending fails,
  leave the card editable so the answer can be corrected or sent again.
  Open-text and code cards provide an inline textarea and their own Send answer action; the
  composer remains available independently. Keep answers independent rather than collecting
  several question cards into one submission. Structured selection cards visibly identify the
  recommended option and rationale; do not infer recommendations from unstructured prose.
  Keep question coverage with the preset in the Document guidance disclosure; show the selected
  mode in its summary and make it read-only after session start. Let users review Included and Not
  included documents in the guidance Sheet and edit a session-scoped Custom selection. In Optional
  coverage, Included paths are priorities and do not forbid other relevant documents; in Mandatory
  coverage, Included paths are required while Not included paths remain optional. The agent updates
  documents incrementally. Reflect submitted card answers and composer messages immediately as
  right-aligned local messages with an accessible sending or failed status. Replace a local echo
  when a newer server event matches its turn ID, or matches its text and attachments if the event
  arrives before the send response; do not confuse it with an older identical message. Keep failed
  sends visible with a shared Retry button that reuses the original key and payload. Do not show a
  message until its attachment uploads succeed, preserve the draft on upload failure, and do not
  persist pending local messages across navigation or reload.
- In Intention Foundation, use the existing primary-action palette (`--ink` and `--inverse`)
  for primary actions and selected question coverage. Do not introduce feature-specific colors;
  keep secondary actions neutral and status tags on their existing semantic colors.
