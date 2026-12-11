# Work-item execution context and details

## Intent

Keep branch assessment, current item-wide file changes, and Activity visible while users inspect workflow steps. Make the pipeline and context rail adjustable, simplify step cards, and put detailed run/step usage information in the main content area.

## Goals

- On wide desktop, show the current net item-wide Changed files list in the right context rail; keep selected-step files in the main content and do not duplicate the item-wide list when no step is selected.
- Let users independently resize the left Pipeline and right Work item context rail. The center content uses the remaining width.
- Support pointer and keyboard resizing, and persist both panel widths per repo.
- Keep step cards focused on step name, description, and status.
- Show selected-run summary information at the bottom of the main content by default; when a step is selected, show that step's execution details there instead.
- Include model, agent, duration, reported cost, token counts, and the server's exact price rates where known.
- Preserve existing read-only file previews and the responsive mobile companion layout.

## Non-goals

- Combine file paths from historical runs or steps into a new aggregate.
- Change how item-wide or step-specific files are discovered or previewed.
- Add resize handles to the reflowed narrow layout or independently resize the center.
- Invent or hardcode frontend pricing rates for engines/models the server does not price.
- Redesign the mobile companion's information architecture.

## Current behavior and data

- The desktop work-item screen has a Pipeline column, a central step/log pane, and a Work item context rail at the existing wide-desktop breakpoint.
- The item-wide `ChangedFiles` mode shows the current branch/worktree net files; its step mode shows the selected step's changes.
- Step cards currently show step id, command/type, status, model, agent, duration, and cost. Stage headers also show stage duration/cost. The step log header shows the selected execution's model and agent.
- `RunStep` already carries engine, model, duration, reported cost, and input/output/cache token counts. Workflow definitions carry optional step names and descriptions.
- The work-item API does not expose model price rates. The server has a Claude list-price table used for estimates; there are no known rates for every engine/model.

## Constraints and behavior

### Layout and files

- Reuse the current wide-desktop three-column layout and preserve its below-wide reflow. Show two accessible vertical separators only in the wide layout: one between Pipeline and center content, and one between center content and the context rail.
- Follow the existing Documentation and Grill split-pane interaction pattern: pointer dragging, arrow-key resizing by 16 px, bounded widths, and local persistence.
- Use the current desktop column widths as defaults: Pipeline 420 px and context rail 360 px. Clamp Pipeline to 300–520 px and context rail to 300–480 px. Persist widths per repo; an absent or invalid stored width uses the default.
- Place the rail's Changed files section between Current branch assessment and Activity. It uses the current item-wide branch/worktree list.
- Keep selected-step files in the main content. With no selected step, do not render a duplicate main-content item-wide list. Preserve existing file statuses, loading/error/empty states, and preview behavior.

### Step cards and execution details

- Show the workflow-provided step name and description where available; fall back to the existing step id and type/command context for older or incomplete definitions.
- Remove per-step model, agent, duration, and cost from step cards. Keep stage-header duration/cost summaries.
- Put an execution details section at the bottom of the central content. With no step selected, summarize the currently selected run. With a step selected, show that step's executions within the selected run.
- Show engine/model, duration, reported cost, and input/output/cache-read/cache-write token counts. If a selected step has multiple executions or models, retain their per-execution distinctions rather than presenting one misleading model/rate.
- Add optional structured rate metadata to the server's step response, using the same server-side pricing source as estimates. Express input, output, cache-read, and cache-write rates in USD per million tokens. Return no rate for an unknown model; the UI must label that rate unavailable and must not infer or hardcode one. Keep reported cost distinct from the unit rates.
- Keep the existing step log's streaming context intact; the bottom details are the source for selected-run/step totals and pricing context.
- Do not add a metrics panel to the separate mobile companion in this change.

## Approaches

- **Existing app split-pane pattern plus server-priced execution details (selected):** Add an execution-specific three-slot layout with two persisted accessible splitters. Reuse run/step usage already returned by the server, and expose exact per-model rates from the server pricing source. This matches existing UI conventions and avoids a stale client-side price table.
- **Keep fixed columns and show tokens/reported costs only:** This avoids interaction and API work, but does not meet the resize or base-price requirements.
- **Use native CSS resize or client-side model prices:** CSS resizing lacks the existing keyboard/persistence behavior, and a frontend price table could diverge from the server's estimate.

## Implementation calls

- Build the resizable layout as an execution-specific component; the center remains flexible between the two resizable outer panels.
- Keep stage-level time/cost summaries, but make step cards concise.
- Keep per-execution model/rate rows when values differ; show run/step totals using the existing server data and label unknown rates explicitly.
- Update the work-item guide and API documentation for the shipped layout and rate metadata.

## Builder discretion

- Keep the rate response backward-compatible with older clients/servers; omitted or null rate metadata means unavailable.
- Use existing shared panels, tokens, local-storage helpers, and accessible separator patterns; do not add a split-pane dependency.
