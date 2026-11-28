# Desktop and web app design

**Status:** approved by the request ("Plan & Implement Project 3") · **Date:** 2026-11-27 ·
**Project:** 3 of 3 (brainstorm phase → shared server → desktop/web app)

## Intent

Teams drive compose from a desktop app (Electron) and a web page instead of the CLI. What they
care about most is **seeing what needs attention** and **tracking everything that was done**.
The screens follow `design/test.md` (the requirements and screen map) and the OFE visual system
in `design/DESIGN.md` (tokens in `design/css-variables.css`), adapted to what the shared server
(project 2, `docs/api.md`) actually offers.

## Stack (decided by the user)

Electron, React, Tailwind, **Radix UI primitives** (with the `radix-ui-design-system` skill:
headless primitives, our own styling, compound components, `asChild`, CVA variants, accessibility
kept intact), Monaco, Framer Motion.

Builder's choices: Vite + TypeScript, Tailwind v4 (`@tailwindcss/vite`), `class-variance-authority`
+ `clsx` + `tailwind-merge`, `@radix-ui/react-icons`, TanStack Query for server state,
React Router, `yaml` for workflow YAML, `@monaco-editor/react` with Monaco bundled locally (no CDN:
works offline and under Electron's CSP), `motion` (Framer Motion), Vitest + Testing Library + MSW,
Playwright for an end-to-end smoke test, `electron-builder` for packaging.

## Where it lives

`app/` at the repo root: one renderer codebase that builds as the **web app** (`npm run build`)
and runs inside **Electron** (`app/electron/`). The Python package and CLI are untouched apart
from a dev-only demo server, a Dex CORS line, one server fix found while building the app
(an event stream stops once its client disconnects; it used to keep writing to the closed
socket until the run ended) and a `run_status` field on the work item body.

## Screens

| # | Screen | Route | Server it uses |
|---|---|---|---|
| 0 | **Connect**: server list, add a server by URL, sign in | `/connect` | `GET /server`, Dex (PKCE) |
| 1 | **New project, step 1: metadata and Clarity** (Clarity on by default; brainstorm chat; clarity documents, questions, verdict, merge) | `/new-project` | `POST /repos`, brainstorm, clarity |
| 2 | **New project, step 2: backlog sync and configuration** (sample backlog, repo settings, pipelines) | `/p/:repo/setup` | backlog, import, settings, workflows |
| 3 | **Dashboard and work item queue** (6-status KPI strip and tabs, search, table with per-status actions, attention list, spend, date range, quick clarify-gate modal; cards on mobile) | `/p/:repo` | dashboard, work items |
| 3b | **Create and import work item** | `/p/:repo/new` | work items, backlog, import |
| 4 / 4b | **Execution detail** (header, stepper, streaming step log, traceability JSON drawer, gate banner, scores when completed, item audit, actions); Needs Attention is the same screen with the gate highlighted | `/p/:repo/items/:key` | work item, runs, events (SSE), trace, changes |
| 5 | **Workflow builder** (read-only viewer: Visual / Split / YAML) | `/p/:repo/workflows` | workflows |
| 6 | **Audit** (filters, paging, CSV export) | `/audit` | audit |
| 7 | **Settings** (server capacity; repo members and roles; repo settings) | `/settings`, `/p/:repo/settings` | settings, members, users |

Top bar on every screen (55 px band): Compose Build wordmark, **server switcher**, **project
switcher** (repos with their attention counts from `GET /dashboard`), date range (Last 7 days,
Last 30 days, custom), total spend for the window, Workflows / Audit / Settings links,
**New Feature / Bug**, and the person menu (name, Admin badge, roles, sign out).

## Behaviour

- **Several servers.** The app keeps a list of servers (URL, name, auth info from `GET /server`)
  and a separate sign-in per server; switching server switches every query. Desktop stores the
  list and tokens in the user data folder, tokens encrypted with Electron `safeStorage`; the web
  app keeps the list in `localStorage` and tokens in `sessionStorage`.
- **Sign-in.** Authorization code + PKCE against Dex, scopes `openid profile email groups
  offline_access`; the id token is the bearer; the refresh token renews it before expiry and on a
  401. Desktop: the main process opens the system browser, receives the code on a loopback
  redirect on the fixed port `http://127.0.0.1:53682/callback` (Dex matches redirect URIs
  exactly, so the Dex configs register that URI; a busy port is a clear error) and
  exchanges it (no CORS in Node). Web: redirect to `/callback`, client id `compose-web`
  (`VITE_OIDC_CLIENT_ID`), Dex gets `web.allowedOrigins` for the token call. A server with auth off
  is used without sign-in.
- **Roles drive the UI.** `GET /me` gives Admin and per-repo roles. Actions the person can't do
  are shown disabled with a tooltip naming the role needed ("Approving needs the Tech lead role");
  a 403 shows the server's `detail` in a toast. Nothing is hidden that the server would let them
  see.
- **Live data.** Queries refetch every 5 s on the dashboard and work item screens; a running
  run's log streams from `GET /runs/{run}/events?stream=true` (reconnects with `Last-Event-ID`
  after a resume). Actions invalidate the affected queries.
- **Work item actions** per status: Pending → **Start** (and Edit, Delete); Started → **Pause**,
  **Inspect**; Needs Attention → **Review Plan** at a gate (quick modal: Approve & Plan / Reject
  (Abort) with a note), **Answer** at a question, **Retry** after a failure; Stopped → **Resume**
  (paused by a person); Buggy → **Relaunch** (retry); Completed → **View**. **Abort** (reason
  required) is in the row menu for any started item.
- **Completion-only scores.** Merge danger, blast radius and the test matrix render only for
  Completed items, always with a "placeholder" badge (the server marks them so).
- **Sample backlog.** Backlog screens carry a "Sample data" badge; nothing reaches Jira, Azure
  DevOps or GitHub.
- **Mobile (≤ 767 px, web).** 2×3 status grid, work item cards, detail with a vertical timeline and
  a sticky Reject / Approve bar at a gate; no streaming log, no workflow builder, no project wizard
  or item authoring (their links are hidden on mobile, per `design/test.md`).
- **Visual system.** Tokens from `design/css-variables.css` plus the values `design/DESIGN.md`
  names (paper `#f7f6f1`, ink `#0e0e14`, hairline `rgba(14,14,20,.22)`, dark canvas `#06111f` for
  terminals and code), Archivo for headings and prose, JetBrains Mono for controls, labels, metrics
  (`tabular-nums`) and code; 1 px hairlines, no shadows; 4 px radius on controls; one primary
  button per row; red only for destructive actions and errors; 0.15 s colour transitions; visible
  focus ring (2 px red, as DESIGN.md's focus outline). Framer Motion for drawer, modal and stepper
  transitions, respecting `prefers-reduced-motion`. Fonts are bundled
  (`@fontsource/archivo`, `@fontsource/jetbrains-mono`) with the documented fallback stacks.

## My calls (check these)

- **Not built, because the server has no API for it:** AI "Enhance" and the inline spec
  brainstorm on the work item form; per-stage LLM bindings and Gemini/OpenCode in the agent picker
  (only `auto`, `claude`, `copilot`); editing and publishing workflows (the builder is a viewer,
  its Save & Publish is disabled with "Editing workflows isn't in the server API yet"); document
  preview/edit of clarity documents (status only: the server lists documents, not their text).
- **The "8 mandatory artifacts"** of `design/test.md` are shown as compose's real clarity
  documents with their real statuses, not a fixed list of 8.
- **"Approve Clarity"** maps to clarity's own flow: answer the approval questions, then Merge; the
  wizard's Continue unlocks when the verdict is PASS and the merge is done, or Clarity is off.
- **Project = repo.** Creating a project registers a repo (`POST /repos`, path on the server or a
  git URL to clone). Stack tags and description are kept locally only (no server field).
- **Dev demo server** (`app/dev/demo_server.py`): the real FastAPI app with a scripted fake engine
  and a seeded repo whose work items cover all six statuses, so the app can be developed, tested
  and demoed without Dex, Claude or Copilot.
- The web app is served on its own (`npm run build` → static files); serving it from
  `compose serve` is left for later.
- **Added while building (not in `design/test.md`):** a **Pause stream** toggle on the step log,
  which freezes the view to read it while new lines buffer ("Resume (n new)"); and below
  1200 px the top bar folds Workflows / Audit / Settings into a **More** menu so it fits from
  768 px. The `/dev/ui` UI kit gallery exists only in the dev server, not in production builds.
- **One more server field:** a work item's body carries `run_status` (its latest run's status),
  so the dashboard offers Retry only for a failed run: a run paused with nothing to wait for is
  also "Needs Attention", and the server refuses to retry it.

## Not in scope

Packaging signed installers and auto-update (the `electron-builder` config is there, unsigned);
push notifications; offline mode; i18n.

## Testing

- Unit and component tests (Vitest, Testing Library, MSW handlers built from real demo-server
  responses): the UI kit, API client (auth headers, refresh on 401, errors), status→action mapping,
  each screen's main paths, role-based disabling, mobile layout switch.
- An end-to-end smoke test (Playwright) against the demo server: dashboard counts, open a gated
  item, approve it, see it move.
- Manual check in a browser at desktop and 390 px widths, and the Electron app launching.
