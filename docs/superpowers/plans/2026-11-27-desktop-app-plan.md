# Desktop and Web App Implementation Plan

> **For agentic workers:** Use subagent-driven-development to implement this plan task by task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Electron desktop app and a web app (one React codebase in `app/`) that drive the
shared compose server: connect and sign in to several servers, see what needs attention, run and
act on work items, follow runs live, create projects with Clarity, and read the audit trail.

**Architecture:** `app/src` is the renderer: `ui/` (the design system: Radix primitives styled
with the OFE tokens, CVA variants), `api/` (typed client per server, auth, TanStack Query hooks,
SSE), `features/<screen>/` (one folder per screen), `shell/` (top bar, switchers, routing).
`app/electron/` holds the main process (window, `app://` protocol, loopback OIDC, encrypted token
store) and a preload bridge (`window.composeDesktop`). The same build runs on the web, where a
`platform` module swaps the bridge for browser storage and redirect sign-in.
`app/dev/demo_server.py` runs the real API with a fake engine and seeded data.

**Tech Stack:** Node 24, TypeScript 5, React 18, Vite 6, Tailwind v4, Radix UI primitives,
`@radix-ui/react-icons`, class-variance-authority, TanStack Query 5, React Router 6, Monaco
(`@monaco-editor/react` + local `monaco-editor`), `motion`, `yaml`, Vitest, Testing Library, MSW 2,
Playwright, Electron, electron-builder. Python side: the existing FastAPI app and `FakeEngine`.

**Spec:** `docs/superpowers/specs/2026-11-27-desktop-app-design.md`

## Global Constraints

- **Radix for every interactive primitive** (dialog, drawer/sheet, dropdown menu, select, tabs,
  tooltip, popover, switch, checkbox, radio group, toggle group, toast, scroll area, progress,
  avatar, label, separator). Never re-implement focus trapping, menus or listboxes by hand. Keep
  `Dialog.Title`/`Description` on every dialog; use `asChild` instead of wrapper elements.
- **Tokens only.** Colours, fonts, radii come from `app/src/styles/tokens.css` (built from
  `design/css-variables.css` and the values DESIGN.md names). No raw hex in components.
- Status names exactly as the server: `pending`, `started`, `stopped`, `needs_attention`,
  `completed`, `buggy`; labels Pending, Started, Stopped, Needs Attention, Completed, Buggy.
- Engines offered: `auto`, `claude`, `copilot` only. Priorities `P0 — Critical`, `P1 — High`,
  `P2 — Normal`.
- Actions a person's role doesn't allow are disabled with a tooltip naming the role; server
  `403`/`409`/`422` `detail` is shown in a toast, never swallowed.
- Sample backlog and placeholder scores are always labelled as such.
- No server API changes beyond what Task 1 lists. The Python test suite keeps passing.
- `npm run typecheck`, `npm run lint` and `npm test` pass at the end of every task.

## Tasks

### Task 1: Demo server and Dex CORS

**Files:** `app/dev/demo_server.py`, `app/dev/README.md`, `deploy/docker-compose/dex.yml`,
`deploy/kubernetes/dex-configmap.yaml`, Helm values if Dex web config is there.

- [ ] `uv run python app/dev/demo_server.py [--port 8765] [--home DIR]` builds a fresh
  `COMPOSE_HOME` (temp dir by default), a git repo `billing-engine-v2` with a few commits, a
  `config.yml` with `defaults.engine: fake`, `server.cors_origins: [http://localhost:5173]`, and
  serves `create_app(home, engines=EngineRegistry({"fake": …, "claude": …, "copilot": …}))` with
  uvicorn (the fake engine registered under all three names).
- [ ] The fake engine's scripts make every built-in step of `automated`, `automated-retry`,
  `bugfix`, `bugfix-retry` produce plausible output: messages, tool calls, file writes
  (`specs/NNN-…/spec.md`, `plan.md`, `tasks.md`, code), usage with costs, short sleeps (0.3–1.5 s)
  so streaming is visible.
- [ ] Seeds, through the HTTP API once the server is up, work items covering all six statuses
  (≥ 2 each, features and bugs, priorities mixed): pending (manual and auto), started (a slow
  script still running), needs_attention at `clarify-gate`, needs_attention after a failure,
  stopped (paused by a person, and aborted with a reason), completed, buggy (scripted so
  `converged-check` fails). Also a test command and repo settings, two members.
- [ ] `--no-seed` skips seeding; `--idle` makes started items wait forever (for tests).
- [ ] Dex: `web.allowedOrigins: ["http://localhost:5173"]` in the sample configs so the web app
  can call the token endpoint.
- [ ] Checks: start it, `curl` `/dashboard` shows non-zero counts for all six statuses.

### Task 2: App scaffold and design system (`ui/`)

**Files:** `app/package.json`, `vite.config.ts`, `tsconfig*.json`, `eslint.config.js`,
`index.html`, `src/main.tsx`, `src/styles/{tokens.css,globals.css}`, `src/ui/*`,
`src/lib/cn.ts`, `src/test/setup.ts`, `src/features/dev/UiGallery.tsx`.

- [ ] Install every dependency the later tasks need (listed in Tech Stack) so later tasks don't
  touch `package.json` dependencies.
- [ ] Tailwind v4 `@theme` from the tokens: paper, paper-2, card (white), ink, muted, line,
  line-strong, canvas (dark), critical, critical-surface, info-tint, positive-tint, plus a
  warning tint for Needs Attention derived as a token (marked `/* not in DESIGN.md: needs-attention
  tint */`). Fonts bundled via `@fontsource`.
- [ ] UI kit, each a styled Radix compound component with CVA variants and tests for keyboard
  and ARIA behaviour where Radix gives it: `Button` (primary, secondary, tertiary, ghost, danger;
  sizes; `asChild`; loading), `IconButton`, `Input`, `Textarea`, `Field` (Label + hint + error with
  `aria-describedby`), `Select`, `Switch`, `Checkbox`, `RadioGroup`, `ToggleGroup` (segmented),
  `Tabs`, `Dialog`, `Sheet` (side drawer on Dialog, Framer Motion slide), `DropdownMenu`,
  `Tooltip`, `Popover`, `Toast` (+ `useToast`), `ScrollArea`, `Progress`, `Avatar`, `Separator`,
  `Badge`, `StatusBadge` (six statuses + run states), `Panel` (hairline card), `Kbd`, `Table`
  (semantic table pieces), `EmptyState`, `Spinner`, `Terminal` (dark canvas log view), `Eyebrow`
  (`/ LABEL` mono caption).
- [ ] `/dev/ui` gallery showing every component and state.
- [ ] Scripts: `dev`, `build`, `preview`, `typecheck`, `lint`, `test`, `test:e2e`.

### Task 3: API layer, auth, servers, shell and routing

**Files:** `src/api/{types.ts,client.ts,auth.ts,pkce.ts,servers.ts,queries.ts,sse.ts}`,
`src/platform/{index.ts,web.ts,desktop.ts}`, `src/shell/*`, `src/routes.tsx`,
`src/features/connect/*`, `src/test/msw/{handlers.ts,fixtures/*.json}`, placeholder screen files.

- [ ] Types for every response used (from real demo-server responses saved as fixtures).
- [ ] `ApiClient(server)`: base URL, bearer from the server's session, JSON errors as `ApiError
  {status, detail, problems?}`, one refresh-and-retry on 401, CSV download for audit.
- [ ] PKCE helpers; OIDC discovery; web redirect flow (`/callback`) and desktop flow through the
  bridge; refresh before expiry; sign out.
- [ ] Server list store (add by URL via `GET /server`, rename, remove, active server) through
  `platform`.
- [ ] Query hooks for every route the screens use, with key factories per server; mutations
  invalidate the right keys; `useRunEvents(runId)` SSE hook with reconnect and `Last-Event-ID`.
- [ ] `useMe()` and `can(action, repo)` mirroring the server's role table, with the "needs the X
  role" message.
- [ ] Connect screen; app shell with the top bar (server switcher, project switcher with
  attention counts, date range, spend, links, New Feature / Bug, person menu) and mobile header;
  routes for every screen with placeholder components (one file per screen) so Tasks 4–8 only
  replace their own files.

### Task 4: Dashboard and queue (screen 3, mobile dashboard)

**Files:** `src/features/dashboard/*`.

- [ ] KPI strip of six clickable cards (total, `features · bugs`), synced with filter tabs
  (`All` + six) in the URL (`?status=`).
- [ ] Search by key or title; table: Work Item (key, title, label `feat/`/`fix/`, priority),
  Type, Status, Workflow Stage (current step + progress bar `n/N`), Est. Cost, Diff (+/−, files),
  Action (per-status primary action + row menu: Inspect, Edit/Delete when pending, Abort).
- [ ] Clarify-gate quick modal (Review Plan): item, gate message, optional note, Approve & Plan /
  Reject (Abort).
- [ ] "Needs your attention" list from `dashboard.attention`; spend for the window.
- [ ] Mobile: 2×3 grid and cards with the primary action.

### Task 5: Create and import work item (screen 3b)

**Files:** `src/features/work-item-new/*`.

- [ ] Tabs **Create** / **Import**. Create: Feature/Bug segmented toggle (shows `feat/` + Build
  Automated or `fix/` + Bug fix workflow), Title, Specification (`inputs.spec`, Monaco markdown
  or textarea), Coding Agent, Priority, Start mode (manual / auto on capacity), pipeline inputs
  (`with_constitution`, `with_checklist`, `skip_clarify`), Create & Queue / Create & Start Run.
  A bug without a repo test command shows the server's reason (`start_error`).
- [ ] Import: provider tabs, board, Sample data badge, Refresh, search, multi-select, mapped
  type, agent, workflow; **Import Selected (N) to Queue** with start mode.
- [ ] Edit mode for a pending item (`/p/:repo/items/:key/edit`).

### Task 6: Execution detail (screens 4 and 4b)

**Files:** `src/features/execution/*`.

- [ ] Header: breadcrumb (project), key + title, status badge, gate badge when passed, branch
  label, total cost, total diff, actions (Pause / Resume / Retry / Abort with reason dialog),
  View Traceability JSON.
- [ ] Stepper from the run's steps grouped as in the design (specify & clarify, plan & tasks,
  analyze, implement, converge-loop) with each step's status, model, engine, duration, cost;
  `clarify-gate` highlighted with `on_reject: abort` when waiting.
- [ ] Step log panel (desktop): opens for the running step or a clicked step; LIVE · STREAMING
  indicator; Pause stream / Resume; Close; dark terminal with messages, tool calls, results;
  history from `/events` for finished steps; per-step changed files from `/changes`.
- [ ] Gate banner (4b): message, options, note textarea, Approve & Plan / Reject (Abort); role
  gating.
- [ ] Completed: test matrix, merge danger, blast radius, all with the placeholder badge; hidden
  otherwise and the evidence column takes the full width.
- [ ] Item audit timeline (who did what, when).
- [ ] Traceability drawer: Sheet with Monaco read-only JSON of the run's events.
- [ ] Mobile: back header, vertical timeline, sticky Reject / Approve bar at a gate, no log.

### Task 7: New project wizard (screens 1 and 2)

**Files:** `src/features/project-new/*`.

- [ ] Step 1: Project name, Repository target (Existing path on server / Git URL toggle), Stack
  tags (chips), Description; **Enable Clarity** switch (on by default).
- [ ] With Clarity on, split screen: brainstorm chat (start, send, live replies through SSE,
  YOU / ARCHITECT AGENT bubbles, design summary status and approval) and the clarity panel
  (start clarity, documents with statuses and an `N/M` counter, verdict, pending questions with
  options/free text answered in a form, validate, merge). Continue to Backlog Sync is disabled until
  the verdict is PASS and merged; with Clarity off it reads Skip Clarity & Continue.
- [ ] Step 2: backlog provider cards (Jira Cloud, Azure DevOps, GitHub Issues; Sample data),
  board, preview table with Sync checkboxes; repo settings (default agent, test command, allowed
  tools); the two pipelines from the repo's workflows; Back to Brainstorm; **Launch Project
  Factory** imports the checked items and opens the dashboard.

### Task 8: Workflow builder (viewer), audit and settings

**Files:** `src/features/workflows/*`, `src/features/audit/*`, `src/features/settings/*`.

- [ ] Workflows: workflow selector; Visual / Split / YAML toggle (Split default); connected graph
  of steps (sequential, `if` with condition, `gate` with options and `on_reject`, `do-while` with
  `max_iterations`, nested steps); Step Inspector (command, model, engine, inputs); YAML in
  read-only Monaco; Save & Publish disabled with the reason; quick-add palette disabled likewise.
- [ ] Audit: table (time, person, action, repo, work item, run, result), filters (repo, person,
  action, work item, since/until), Load older (cursor `next`), Export CSV (all pages), denied rows
  marked.
- [ ] Settings: server name/version, capacity (Admin) with slots in use; per repo: members table
  (role select, add by email or from `GET /users`, remove), repo settings form.

### Task 9: Electron

**Files:** `app/electron/{main.ts,preload.ts,oidc.ts,store.ts,protocol.ts}`,
`app/electron-builder.yml`, build script.

- [ ] Main window loads the Vite dev server in dev, `app://compose/` (dist with SPA fallback) in
  production; context isolation on, node integration off, sandboxed preload, strict CSP,
  external links open in the system browser.
- [ ] `composeDesktop` bridge: `servers.get/set`, `tokens.get/set/clear` (safeStorage),
  `auth.signIn({issuer, clientId, scopes})` → loopback PKCE flow in main, returns tokens;
  `auth.refresh`.
- [ ] `npm run desktop` (dev) and `npm run desktop:build` (packaged, unsigned) work; macOS menu.

### Task 10: End-to-end, docs, final review

- [ ] Playwright smoke against `demo_server.py --idle` and `vite preview`: dashboard counts, open
  the gated item, approve, status moves on; mobile viewport dashboard.
- [ ] `docs/app.md` (run, build, sign-in, several servers, what's sample/placeholder), README
  link, `app/README.md`.
- [ ] Whole-branch review against the spec and the design rules; fix findings.
