# Desktop and web app

Compose Build is the app for teams who drive compose without the CLI. It talks to one or more
compose servers (`compose serve`, see [HTTP API](api.md)) and shows what needs attention and
everything that was done: the work item queue, live runs, gates to approve, and the audit trail.

One React codebase in `app/` builds as a **web app** (static files) and runs inside an
**Electron desktop app**. The design is in the
[desktop app design](superpowers/specs/2026-11-27-desktop-app-design.md).

## Screens

| Screen | Route | What it does |
|---|---|---|
| Connect | `/connect` | the server list: add a server by URL, sign in, pick the active one |
| Projects | `/` | the server's projects; a full-width overview above the project cards summarizes projects, action needed, running and completed work, and test failures for the selected date range, alongside a horizontal Features/Bugs activity heatmap with bucket counts (daily squares through 14 days, weekly totals through 84 days, then up to 7 longer-range periods; it does not show Git commits); each project card has its own **For you**, expanded by default to compact rows (the item, what to do, how long it has waited, Show me and the action), then how many are not started yet or waiting on others; spend remains on each project card; a **+** button opens that project's New work item screen |
| New project | `/new-project`, then `/p/:repo/setup` | register a repo; Fidelity Consolidation (brainstorming chat, consolidation documents, questions, verdict, merge); then the backlog sync and repo configuration |
| Dashboard | `/p/:repo` | Independent status toggles (All selects active statuses; Completed and Archived are off initially), the queue with per-status actions (Start, Pause, Review Plan, Answer, Retry, Resume, Relaunch, View), Archive/Unarchive for Pending or Stopped items, and per-row Guide me tours where available, an Action needed filter with a count, search, date range and project spend; the spend summary starts collapsed and expands to show Brainstorming, Fidelity consolidation, work items, and any other project activity; each row's Diff sums change activity across the item's runs and steps |
| Brainstorming | `/p/:repo/foundation` | open from the project dashboard with **Brainstorming**: the project's foundation session (one shared conversation from Brainstorming to Fidelity Consolidation), the Fidelity Foundation documents, and run details |
| New work item | `/p/:repo/new` | create a feature or bug, or import from the backlog |
| Work item | `/p/:repo/items/:key` | ordered run history for retries (latest selected by default; each run shows its verification result when available, otherwise execution status, and has its own workflow, pipeline, events, changes and traceability), stepper, streaming step log, gate review and actions for the latest run; Total diff matches the dashboard's cumulative run/step change activity, while the Changed files panel shows the current net branch diff or the selected step's files (click one to read its current content); current-branch Git assessment and unknown impact evidence, audit, and a sample test matrix on completed items when sample data is on |
| Workflows | `/workflows` | the server's workflows, shared by every project (Config → Workflows): a read-only viewer, Visual, Split and YAML. A project picks which one its features and bugs run in its settings |
| Audit | `/audit` | who did what: filters, paging, CSV export; every project is in the filter, and where you aren't Superuser it shows only your own entries |
| Settings | `/settings`, `/p/:repo/settings` | server capacity; project members, roles and settings (test command, tools, engine, the feature and bug workflows) |
| Documentation | `/documentation` | the in-app handbook: a first-work-item quickstart and detailed guides for connection, projects, Foundation, work items, runs, review, settings, and troubleshooting; topics use `?section=` links and a compact selector on mobile |

The Brainstorming page is one continuous **foundation session** per project, the same thread for
every member (see [The foundation session](consolidation.md#the-foundation-session)). The header
shows the project, the chapter (Brainstorming or Fidelity Consolidation), and the state (Compose is
working, Waiting for you, Done, Failed), with **Stop**, **New session** and **History**.

- **The message box is always open.** A message sent while Compose works is queued, labelled
  with who sent it ("N queued"), and delivered together when it is free; the sender can cancel
  it, or **Send now** after a Stop.
- **Question cards** (single choice, multiple choice or text, the recommended option marked,
  **Other...**) are answered in place by any member; answering is the reply.
- **Activity** appears as folded steps in Brainstorming (what Compose read or looked up) and as a
  live checklist while Fidelity Consolidation runs.
- **The handoff card**, **Ready for Fidelity Consolidation?**, shows the reviewed summary with
  **Keep talking** and **Start Fidelity Consolidation**. Any member may click; the click is the
  approval.
- **Fidelity Consolidation** documents are highlighted in the Documents rail while it runs
  (**Updating...**, then **Changed** or **Added**); open one to see what changed against the
  published version. A closing card lists what it produced and the next step (its document
  links open the published version once merged), and a failed run offers **Retry**.
- **New session** (confirmed) archives the thread and starts an empty one. A brainstorming session waiting
  for you, stopped or failed ends there, with its unapproved design summary set aside, and
  queued messages are cancelled; while Compose is working or Fidelity Consolidation is in progress it
  is refused.
- **History** lists archived sessions (including earlier brainstorming sessions, migrated); open one
  to read it, or **Restore** it (confirmed, as for New session) as the active session. **Run
  history** shows the individual runs' details, read-only.
- If live updates stop (for example when the sign-in has expired), the page says so above the
  thread.

### Foundation workspace navigation

Open **Brainstorming** from a project's dashboard to reach its Foundation page. The
**Fidelity Foundation** tab shows the session thread beside the Documents rail on
wide desktop screens; choose **Run history** to inspect run details. Select a document to read it as Markdown or Raw Content.

The Documents rail groups files under **Published** and **Working**. Published starts
expanded, Working starts collapsed, and each group can be collapsed independently. On wide
desktop screens, drag the vertical divider to resize the rail. You can also focus the divider
and press Left or Right to resize by 16 px per key press. The rail starts at 260 px, is
constrained to 220–420 px, and remembers its width separately for each project.

At narrower widths, the conversation and Documents rail stack. In short windows, the page
can scroll normally so the conversation and its controls remain reachable.

On short desktop windows, long setup, Foundation, settings, and work-item edit screens
scroll within the app so their lower controls remain reachable. On narrower windows,
pages scroll normally; wide desktop panes scroll only when their content overflows.

The top bar on every screen has the server and project switchers, the date range, total spend
(from 1280 px wide), Workflows / Audit / Settings (in a **More** menu under 1200 px), **Advisory Tour**, **New
Feature / Bug** and the person menu. **Advisory Tour** shows how many items need you (the For you list, not manual items still to start); clicking it starts a guided tour of the first one, which points at what to do and never clicks for you, with **Next item** at the end. **Show me** on a project card row and **Guide me** on an eligible dashboard table row start that row's tour. Neither row button is on mobile. Under 768 px (web only) the app is a mobile companion: a
2 × 3 status grid, work item cards, a vertical timeline and a sticky Reject / Approve bar at a
gate. Authoring (the project wizard, new work items, workflows) is left out on mobile.

## Run it

Everything runs from `app/` (`npm install` first).

```sh
# 1. a compose server to talk to: the demo server, seeded, no sign-in (see app/dev/README.md)
uv run python app/dev/demo_server.py            # from the repo root, http://127.0.0.1:8765

# 2. the web app in dev mode against it
cd app
VITE_COMPOSE_SERVER=http://127.0.0.1:8765 npm run dev   # http://localhost:5173
```

`VITE_COMPOSE_SERVER` only seeds the server list on first start; without it, the app opens on
Connect and you add the server's URL there. The demo server allows the origins
`http://localhost:5173`, `http://127.0.0.1:5173` and `http://localhost:4173`.

To try the app with a real project and coding engine instead of seeded data, follow the
[Todo Lite demo](../demo/README.md).

| Command | What it does |
|---|---|
| `npm run dev` | web app with hot reload on `http://localhost:5173` |
| `npm run desktop:dev` | Vite plus Electron loading it (hot reload in the window) |
| `npm run desktop` | Electron against an already running `npm run dev` |
| `npm run build` | type-check and build the web app into `app/dist/` (static files, serve them from any web server; routes are client-side, so send unknown paths to `index.html`) |
| `npm run preview` | serve `app/dist/` on `http://localhost:4173` |
| `npm run desktop:build` | build and package the desktop app, unpacked, into `app/release/` |
| `npm run desktop:dist` | the installers: dmg and zip (macOS), NSIS (Windows), AppImage (Linux), unsigned |

The packaged app loads its bundle over its own `app://compose` protocol. `COMPOSE_DEV_URL`
points Electron at another dev server, `COMPOSE_USE_DIST=1` makes an unpackaged run use
`app/dist/`, and `COMPOSE_USER_DATA` moves its data folder. The window's minimum size is
1024 px wide. On macOS, development runs use the Compose Dock icon but may still be named
Electron by the Dock; packaged builds use the Compose Build name.

## Servers and sign-in

The app keeps a list of servers and a separate sign-in for each; switching server switches
everything on screen. The desktop app stores the list in its data folder with the tokens
encrypted (Electron `safeStorage`); the web app keeps the list in
`localStorage` and the tokens in `sessionStorage` (gone when the tab closes).

Adding a server reads `GET /server`. When the server has no `auth.issuer`, the app uses it
without sign-in (every request acts as `local`, an Admin). Otherwise people sign in to the
server's Dex with authorization code and PKCE (scopes `openid profile email groups
offline_access`); the app sends the id token as the bearer and renews it with the refresh token.

Dex needs two public clients, and the server must accept both as token audiences:

```yaml
# dex.yml
web:
  allowedOrigins: ["https://compose.example.com"]   # the web app's origin (token call from the browser)
staticClients:
  - id: compose-desktop        # the desktop app
    name: Compose desktop
    public: true
    redirectURIs: [http://127.0.0.1:53682/callback, http://localhost:53682/callback]   # exact match
  - id: compose-web            # the web app
    name: Compose web
    public: true
    redirectURIs: [https://compose.example.com/callback]

# the compose server's config.yml
auth:
  issuer: https://dex.example.com
  client_ids: [compose-desktop, compose-web]
  public_client_id: compose-desktop
server:
  cors_origins: [https://compose.example.com]   # the web app's origin
```

- **Desktop:** the main process opens the system browser, receives the code on
  `http://127.0.0.1:53682/callback` and exchanges it itself. The port is fixed because Dex
  matches redirect URIs exactly (it has no any-port loopback rule). If the port is taken, by
  another sign-in still waiting in a second app window or by another program, sign-in stops with
  "Another sign-in is in progress or port 53682 is in use"; starting a new sign-in cancels the
  app's own pending one first. It signs in with the client id `GET /server` names
  (`public_client_id`, default `compose-desktop`).
- **Web:** the browser goes to Dex and comes back to `<web origin>/callback`, with the client id
  `compose-web` (change it at build time with `VITE_OIDC_CLIENT_ID`). Dex must list the web
  origin in `web.allowedOrigins`, and each compose server the web app talks to must list it in
  `server.cors_origins`.
- Servers don't need to list the desktop app in `cors_origins`: the desktop app adds the CORS
  headers for its own `app://` window itself.

The ready-made Dex and server configs in [Deploying the server](deploy.md) already have both
clients (with `http://localhost:5173` as the web origin).

### Roles

`GET /me` gives the person's Admin flag and their role in each project (Member, Tech lead,
Superuser). The app shows everything the server lets them see; actions their role can't
do are shown **disabled, with a tooltip naming the role needed** ("Approving needs the Tech lead
role"). If the server still refuses (403), its reason shows in a toast.

## Sample, placeholder and not built

- **Sample backlog.** The Jira / Azure DevOps / GitHub backlog in the project setup and the
  import panel is the server's sample data, marked "Not connected" and "Sample data" (the server
  always says `connected: false`). Nothing reaches those tools. Each imported item's Activity
  starts with "Imported from Jira ENG-102" (its own `work_item_create` audit row).
- **Change assessment.** For an item with a branch, the current Git commit and default
  branch are checked for fast-forward eligibility; a diverged branch gets a non-mutating
  trial merge. The panel names the assessed SHAs, conflicts and any uncommitted changes
  excluded from the trial. It is about the current branch, not the selected historical run;
  it does not certify CI, review or deployment safety. Blast radius and production disruption
  remain Unknown until a deployable map and linked production telemetry exist. Assessment
  failures are shown explicitly. With sample data enabled, completed items still show a
  separate made-up test matrix with a Placeholder badge, never a measured test result.
- **Not built** (the server has no API for them yet): AI "Enhance" and the inline spec brainstorming
  on the work item form; editing and publishing workflows (the builder is a viewer, Save &
  Publish is disabled); previewing or editing consolidation documents (the app shows their status);
  per-stage model bindings and Gemini / OpenCode in the agent picker (only `auto`, `claude`,
  `copilot`).
- Project stack tags and description are kept in the browser / desktop app only.

## Testing

From `app/`:

| Command | What it runs |
|---|---|
| `npm test` | unit and component tests (Vitest, Testing Library, MSW handlers built from real demo-server responses) |
| `npm run typecheck`, `npm run lint` | TypeScript and ESLint |
| `npm run test:e2e` | Playwright smoke tests in `app/e2e/` |

`npm run test:e2e` starts its own servers: the demo server with `--idle` on port 8767 (a fresh
home in the OS temp folder; seeding takes about a minute) and a build of the web app pointed at
it, served by `vite preview` on port 4173. Those ports must be free (`E2E_API_PORT` and
`E2E_WEB_PORT` change them; the demo server only allows `http://localhost:4173` as a preview
origin). It needs `uv` and the Playwright browser (`npx playwright install chromium`). The tests
check the dashboard counts and queue, approve a clarify gate from the quick review and see the
item move on, the current-branch assessment of a completed item without sample data,
the gate decision in the audit trail,
and the phone layout at 390 × 844.

## Design system

The look follows `design/DESIGN.md`: paper and ink colours, 1 px hairlines and no shadows, a
4 px radius on controls, Archivo for headings and prose, JetBrains Mono for controls, labels and
numbers, one primary button per row, red only for destructive actions and errors.

- **Tokens:** `app/src/styles/tokens.css` is the canonical token source, exposed to Tailwind v4
  by `@theme` in `globals.css` as utilities (`bg-paper`, `text-ink`, `border-line`, …).
- **Components:** `app/src/ui/` wraps Radix primitives (dialog, dropdown menu, select, tabs,
  tooltip, popover, toast, …) with our styling and CVA variants; import them from `@/ui`.
  `Tip` explains disabled controls.
- **Gallery:** `/dev/ui` shows every component and state (`http://localhost:5173/dev/ui`). It exists
  only in the dev server (`npm run dev`), not in production builds.
