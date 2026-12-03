# Desktop UX pass (F1–F5)

Short design. The user asked for these five changes and chose "just take care of it" over more
questions, so the calls below are Claude's, stated to the user before building.

## Why

The app reads as a web page inside a window: a centred 1400 px column with empty sides, and a
whole-window scroll even when the content would fit. Each server holds several projects, but the
app opens straight into one. Sample data shows up as if it were real.

## F1 — feels like a desktop app

- The shell fills the window: the top bar stays fixed, `main` takes the rest of the height, and screens
  use the full width (comfortable gutters, no 1400 px cap on working screens; forms keep a readable width).
- Screens with a long part (queue, pipeline + log, audit) scroll that part only, so the window itself
  doesn't scroll. Below ~640 px of height, or on phones, it falls back to normal page scroll.
- Top bar: Total Spent removed (per-project spend stays on the project screen). Workflows, project
  settings and server settings go into one **Config** menu, next to Audit.
- The project screen loses the Foundation button. Its place is **Brainstorm again**, a screen at
  `/p/:repo/foundation` with the brainstorm conversation and Clarity side by side, plus the past runs.
  Starting a brainstorm there asks the server to start Clarity when the summary is approved
  (`then_clarity`), so Clarity runs even if the window is closed.

## F2 — pipeline stages

- Each stage is a collapsible group whose header shows the stage's status (pending / running / waiting /
  done / failed), step count, time and cost. The stage that's running or waiting opens by default; the
  others start collapsed. Clicking a header toggles it.
- Stages can be declared in the workflow YAML with an optional top-level `stages:` list
  (`- name: specify & clarify` / `steps: [constitution, specify, clarify]`), checked against the
  workflow's top-level step ids. `automated` declares the five the user listed: specify & clarify →
  plan & tasks → analyze → implement → converge loop. Without `stages:`, the app falls back to its
  built-in grouping (one stage per top-level step for unknown workflows).

## F3 — sample data only when asked for

- `compose serve --sample-data` (or `server.sample_data: true` / `COMPOSE_SAMPLE_DATA=1`) turns sample
  data on. It's off by default.
- Off: the backlog endpoint returns `connected: false` and no items, import is refused (409), and
  completed work items carry no placeholder scores. `GET /server` reports `sample_data`.
- The app says "not connected" on Import and in project setup, and hides scores when there are none.

## F4 — choose the workflow per item

- A work item stores its `workflow`. The form preselects the type's default (`automated` for a
  feature, `bugfix` for a bug) and lists the repo's other work-item workflows (those that take a
  `spec`, excluding foundation and `-retry` workflows; the list endpoint flags them with `work_item`).
- Retry uses `<workflow>-retry` when it exists, else starts the item's workflow again.
- `with_constitution` and `skip_clarify` leave the form and the work-item API (only `with_checklist`
  stays). The workflow file keeps them for CLI runs; stored values on old items are ignored.

## F5 — projects first

- `/` is the server's project list: each project with its status counts, what needs attention and
  spend for the date range, and a button to open it. New project lives there too.
- The wordmark goes to the list; the project screen has a breadcrumb `Projects / <repo>`; the project
  switcher stays in the top bar, with "All projects" at its top.

## Approaches considered

- Layout: (a) full-height shell with per-pane scroll (chosen: matches how desktop tools behave);
  (b) keep page scroll and only widen the column (cheaper, but leaves the "web page" scroll the user
  dislikes); (c) a left sidebar navigation (bigger change than asked for).
- Clarity after brainstorm: server-side `then_clarity` (chosen: survives a closed window) vs. the app
  starting Clarity when it sees the approval (lost if the app is closed).
- Stages: YAML `stages:` (chosen, as the user suggested) vs. a per-step `stage:` key (scatters the
  grouping across nested steps).

## Left to the builder

Exact breakpoints, empty states and copy; how the demo server mirrors the new server behaviour.
