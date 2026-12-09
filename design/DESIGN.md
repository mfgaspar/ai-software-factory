# Compose Build design system

This is the visual and interaction source of truth for Compose Build's shared UI. It describes
the current web and Electron application and its responsive mobile companion. The native
mobile section is forward-looking guidance only: Compose Build does not currently ship a
native mobile client.

For implemented platform capabilities, see [the application guide](../docs/app.md). The live
token and component implementations are in `app/src/styles/` and `app/src/ui/`.

## Product surfaces

| Surface | Shipped behavior | Design guidance |
| --- | --- | --- |
| Electron desktop | The React application runs in an Electron window; its minimum width is 1024 px. | Keep the shared shell and components. At wide, tall window sizes, panes may scroll independently; short windows and overflowing content must keep their controls reachable. |
| Web app | The same React application runs in a browser and connects to one or more Compose servers. | Preserve browser navigation, page scrolling, responsive layouts, and browser-compatible interactions. Do not assume Electron-only capabilities are available. |
| Mobile companion | The web app adapts below 768 px. It provides mobile status, work-item cards, a vertical timeline, sticky gate actions, and a chat-first Fidelity Foundation Grill with question cards and a collapsed document disclosure. | Treat it as a focused read-and-act companion, not a squeezed desktop layout. Keep the Grill transcript as the main scroll area, its composer reachable, and secondary documents available without competing with chat. |
| Native mobile | No native client is currently implemented. | Future native work should reuse the product's semantic color, type, status, and interaction roles while adapting navigation and controls to platform conventions. Treat this as a direction, not a shipped specification; do not invent frameworks, screens, or token values here. |

The mobile web breakpoint and current feature coverage come from `docs/app.md` and the
application's responsive implementation. Change this table when shipped behavior changes.

## Visual foundations

### Tokens

Use the CSS custom properties from `app/src/styles/tokens.css`, exposed through Tailwind v4
in `app/src/styles/globals.css`. Prefer token-backed classes or `var(--token)`; do not add
one-off colors, radii, shadows, or type values when an existing role applies.

| Role | Token(s) | Use |
| --- | --- | --- |
| Page and raised surfaces | `--paper`, `--paper-2`, `--card` | Page canvas, subtle hover/disabled surface, and cards or controls |
| Primary and secondary text | `--ink`, `--muted`, `--inverse` | Main content, metadata or disabled labels, and text on dark fills |
| Structural edges | `--line`, `--line-strong` | Hairline separation and stronger control edges |
| Semantic feedback | `--critical`, `--critical-surface`, `--critical-ink`; `--info-tint`, `--info-ink`; `--positive-tint`, `--positive-ink`; `--attention-tint`, `--attention-ink`; `--neutral-tint` | Errors/destructive actions, information, success, attention, and neutral status |
| Activity visualization | `--activity-green-soft`, `--activity-green`, `--activity-yellow`, `--activity-red` | The activity heatmap only; preserve its semantic progression |
| Terminal surfaces | `--canvas`, `--term-text`, `--term-tool`, `--term-result`, `--term-error`, `--term-system`, `--term-line` | Terminal and code surfaces; `--canvas` is not the page background |

The light token values are the default. The shared app also supports a dark palette through
`data-theme="dark"` on the document root. When there is no saved choice, the app follows the
operating-system preference; an explicit Light or Dark choice is stored locally. Keep both
palettes in the semantic token system and set the matching `color-scheme` for native controls.

Use the matching semantic foreground token on a tinted surface. Critical red is for errors
and destructive actions, not routine emphasis. Keep informational, positive, and attention
tints scoped to their status meaning. Add a token to the stylesheet and Tailwind theme before
using a new recurring visual value; do not silently substitute raw values.

### Typography

- Use `--font-archivo` for prose and headings, and `--font-jetbrains` for controls, labels,
  compact metadata, code, and tabular data.
- Use the named Tailwind type steps defined in `globals.css`: caption (10 px), xs (12 px), sm
  (14 px), base (16 px), heading (24 px), and display (36 px). Keep the established roles;
  do not introduce arbitrary sizes to solve a local spacing issue.
- Use tabular numerals for costs, metrics, and counts where alignment aids comparison.

### Shape, borders, and motion

- Controls use `--control-radius` (4 px). Structural surfaces use the existing `rounded-sm`,
  `rounded-md`, or `rounded-lg` roles only where the component pattern calls for them.
- Create structure with `--line` and `--line-strong`. The system does not define elevation
  shadows; do not add shadows or decorative gradients as a substitute for hierarchy.
- Use `transition-tone` for color changes. Honor `prefers-reduced-motion`; motion used for
  dialogs or sheets must preserve their focus and dismissal behavior.

## Shared components and interaction

- Prefer the shared primitives in `app/src/ui/` (import from `@/ui`) over styling raw
  elements or using Radix primitives directly. Add a shared primitive when a pattern will be
  reused; keep feature-only structure in the feature.
- `RadioGroupItem` has a `segmented` variant for compact, button-like single-choice rows; use the
  default variant when options need a label and description. `MarkdownInlineContent` renders
  inline-only Markdown (no block elements) inside labels and descriptions. `ErrorNote` is the
  shared `role="alert"` block for recoverable inline errors; do not restyle it per feature.
- Each local echo clears at most one matching server event, so repeated identical sends are
  kept in order. A pending echo counts as in-flight work for conversation status. The
  "New messages" badge ignores history present when a session loads and clears whenever the
  conversation returns to the latest message; it is announced by a live region outside the
  "Jump to latest" button.
- Use one `primary` action per action row. Rank other actions as `secondary`, `tertiary`, or
  `ghost`. Use `danger` only for destructive actions; disabled destructive actions use the
  normal disabled treatment, not a red fill.
- Buttons expose small, medium, and large sizes. Text buttons and inputs use 44 px or taller
  for their standard size. Preserve the shared `IconButton` variants: medium is 40 px on fine
  pointers and 44 px on coarse pointers; small is 32 px on fine pointers and 44 px on coarse
  pointers. Do not shrink touch targets below the implemented coarse-pointer size.
- Use `Field` with controls so labels, hints, required state, and errors are programmatically
  connected. Errors use the field error pattern and are announced; do not rely on color alone.
- Give icon-only buttons an accessible name. Keep every action available without hover and
  keyboard-operable with a visible `:focus-visible` indicator.
- Use shared `Dialog` and `Sheet` patterns for modal and drawer interactions. Dialogs require
  an accessible title and description and retain Radix focus trapping, Escape dismissal, and
  focus return.
- Explain permission-gated disabled actions with `Tip` where the user needs to know which
  role is required. Surface server failures through the existing notification patterns; do
  not make a failed action look successful.
- Preserve loading, empty, error, disabled, and success states. Follow existing feature
  patterns and server state names rather than inventing new status semantics.
- In agent conversations, align user messages right and agent messages left, constrain bubbles
  to readable line lengths, and keep speaker labels visible. Render tool activity and errors as
  separate status/alert items rather than message bubbles; group activity chronologically by
  turn, automatically expand the newest group and collapse the previously open group. Collapse
  the open group when the agent replies; later activity opens its group again. Keep earlier groups
  to concise summaries. Update each running operation in place and retain
  completed details. Show relative paths and durations where available, plus only generic
  elapsed Working time; never expose raw commands, search text, tool output, or internal
  reasoning. Coalesce native progress events to the latest plain-text status per turn, separate
  from operation counts; newer progress reopens its group and an assistant reply collapses it.
  Provider coverage differs: Claude can report generic thinking and skill-tool use, while Copilot
  can also report bounded intent and named skill events. Show only fixed Thinking, bounded intent,
  or validated skill names; never show reasoning text, skill content or paths, commands, tool
  output, or search text. While an agent turn is queued or running, the Send action becomes a
  progress-indicating Stop action. Keep the conversation log accessible and keyboard-scrollable.
- In Fidelity Foundation, keep the conversation and document list available together on desktop
  and web; open a selected document in the shared right-side Sheet. On mobile, prioritize the
  conversation and shared Grill composer, and put the document list behind a collapsed,
  bounded disclosure. Render structured agent questions as accessible typed cards, but keep the
  composer available as a free-text answer path; surface a trailing plain-text question as a
  card if the agent omits the structured format, converting clear “A, or B?” alternatives into
  clickable choices. Render Markdown in card questions and explanations and inline formatting
  in choice labels. Structured single- and multi-select cards visibly identify the recommended
  option and rationale; do not infer recommendations from unstructured prose. Keep question
  coverage with the preset in the Document guidance disclosure; show the selected mode in its
  summary and make it read-only after session start. Let users review Included and Not included
  documents in the guidance Sheet and edit a session-scoped Custom selection. In Optional coverage,
  Included paths are priorities and do not forbid other relevant documents; in Mandatory coverage,
  Included paths are required while Not included paths remain optional. The agent updates
  documents incrementally. Reflect submitted card answers and composer messages immediately as
  right-aligned local messages with an accessible sending or failed status. Replace a local echo
  when a newer server event matches its turn ID, or matches its text and attachments if the event
  arrives before the send response; do not confuse it with an older identical message. Keep failed
  sends visible with a shared Retry button that reuses the original key and payload. Do not show a
  message until its attachment uploads succeed, preserve the draft on upload failure, and do not
  persist pending local messages across navigation or reload.
- In Fidelity Foundation, use the existing primary-action palette (`--ink` and `--inverse`)
  for primary actions and selected question coverage. Do not introduce feature-specific colors;
  keep secondary actions neutral and status tags on their existing semantic colors.

## Platform adaptation rules

### Electron desktop

- Use the shared React shell and token system; do not fork desktop-only colors or component
  variants without a product need.
- Respect the 1024 px minimum window width and the shell's wide/tall versus short-window
  scrolling behavior. Keep split panes resizable and keyboard-operable where implemented.
- Desktop-only controls may use hover affordances, but their actions and state must also be
  discoverable with keyboard focus.

### Web

- Keep all app routes usable in the browser and allow normal page scrolling when a pane-based
  layout is too narrow or too short.
- Keep server, authentication, and browser-storage behavior consistent with `docs/app.md`;
  design guidance must not imply that web has Electron's secure storage or native window
  behavior.
- Reflow navigation and controls rather than clipping or requiring horizontal scrolling for
  ordinary page content.

### Responsive mobile companion (web)

- Use the existing under-768 px companion layout and its reduced information architecture.
- Keep the Fidelity Foundation Grill's shared composer available for starting sessions,
  messaging, stopping turns, and attachments; keep coverage mode read-only after session start.
- Prioritize status overview, work-item cards, timeline context, and gate decisions. Keep gate
  actions reachable in the sticky action bar without obscuring content.
- Omit authoring surfaces that the application does not support on mobile. Do not present
  desktop row-only tours or controls in this layout.
- Use touch-sized controls and avoid hover-only meaning or actions.

### Future native mobile (proposed)

- Reuse the same semantic roles, status language, typography intent, and action hierarchy.
- Adapt navigation, sheets, keyboard handling, safe areas, and touch interactions to the
  chosen native platform rather than copying browser chrome or desktop pane layouts.
- Keep these principles provisional until a native client, supported platforms, and their
  requirements are defined. A future implementation must update this guide with observed
  platform behavior and tested design decisions.

## Applying and reviewing the system

For any UI task:

1. Read this guide and `docs/app.md` to identify the relevant client and shipped capabilities.
2. Check the existing token, component, and feature patterns before adding a new one.
3. Keep shared appearance consistent across clients; make responsive or native adaptations
   explicit and preserve their interaction semantics.
4. Verify keyboard focus, accessible names and field descriptions, disabled/loading/error
   states, touch reachability, and reduced-motion behavior for the changed surface.
5. Update this guide and `docs/app.md` when shipped platform behavior or a shared convention
   changes.
