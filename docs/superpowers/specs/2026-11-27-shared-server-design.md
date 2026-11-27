# Shared server design

**Status:** draft for approval · **Date:** 2026-11-27 · **Project:** 2 of 3 (brainstorm phase → shared server → desktop/web app)

## Intent

Teams want to drive compose from a desktop app and a web page instead of the CLI, and what
they care about most is seeing what needs attention and tracking everything that was done.
Project 3 builds those screens (the designs in `design/`). This project builds the server
they talk to: compose running on a shared machine for 10–20 people, who sign in, hold roles,
queue work items, act on them, and leave an audit trail of who did what.

Success: a team can deploy one compose server with Docker Compose (or Kubernetes, or Helm),
sign in through Dex, add work items by hand or from an on-screen sample backlog, start them
by hand or let the server start them as capacity frees up, approve the clarify gate only if
they are a tech lead on that repo, pause and retry runs, and read back a per-person audit of
every action, all through the HTTP API the desktop app will use.

## Goals

- Sign-in through **Dex** (OIDC); every API request is tied to a person.
- **Roles**: Admin (whole server) and, per repo, Superuser, Tech lead and Member.
- **Work items** with six statuses, **Pending, Started, Stopped, Needs Attention, Completed,
  Buggy**, and the actions Start, Pause, Resume, Retry and Abort.
- A **capacity-based scheduler**: manual start by default; per item, "start automatically on
  capacity".
- A **per-person audit trail** of every action.
- **Dashboard data** for the queue screen: counts per status split into features and bugs,
  and spend for a date window.
- **Deployment**: Docker Compose first; Kubernetes example manifests and a Helm chart.
- Scale by running **more servers**; one person can use several, all signing in through one
  shared Dex.

## Non-goals

- The desktop and web apps (project 3).
- Real backlog sync with Jira, Azure DevOps or GitHub. The server serves **sample backlog
  data** so the import screens work; importing a sample item creates a real work item.
- Real merge-danger, blast-radius and test-matrix scores. The server returns **placeholder
  values**, stable per work item, flagged as placeholders.
- Gemini and OpenCode engines (the coding agent is `auto`, `claude` or `copilot`).
- User instructions (in-app help).
- Several replicas of one server, Postgres, or a work queue shared across servers.
- Editing workflows from the API (the Workflow Builder screen). *My call:* it was mentioned
  as an Admin power but nothing was asked of it yet; it comes with or after project 3.
- AI "Enhance" and spec-brainstorm helpers on the work item form.
- Pushing branches or opening pull requests. **Decided by the user: to be settled later.**
  Finished work stays on its branch in the server's clone, and the work item shows that
  branch's name with its other information.

## Anti-goals

- Anything that breaks today's single-person use: `compose serve` on a laptop with no auth
  configured, and the CLI, keep working exactly as now.
- Trusting identity the caller types in. Once Dex is configured, the `by` fields in request
  bodies are ignored in favour of the signed-in person.
- An action that changes something without an audit entry.

## Constraints

- Builds on the existing FastAPI server (`src/compose/api/app.py`), SQLite store
  (`$COMPOSE_HOME/compose.db`, migrations in `core/migrations/sqlite/`) and in-process runner.
- One server is one process with one data volume. On Kubernetes: one replica, `Recreate`
  rollout, a persistent volume for `$COMPOSE_HOME`.
- Engines run as the server's own account: every person's runs use the server's Claude and
  Copilot credentials and its git credentials, supplied as secrets.
- The OpenAPI copy in `docs/openapi.json` and `docs/api.md` stay in step with the API.

## Approaches

1. **Extend the current server** — *chosen.* Auth, roles, work items, audit and scheduler are
   added to the existing server and SQLite store. One pod per server; scale by adding servers.
   Cheapest, builds on what exists; the cost is one replica per server and that a restart
   interrupts the runs in flight.
2. **Postgres plus workers.** Runs move to worker pods pulling from a queue, data to Postgres,
   checkouts to shared storage; several replicas per server. Far more than 10–20 users need; it
   could come later behind the same API.
3. **A sign-in proxy (oauth2-proxy) in front.** Less sign-in code, but compose still needs
   roles and audit, trusts a forgeable header, and cookie sign-in fits poorly with a desktop
   app connected to several servers.

The user picked 1, after confirming that scaling means adding servers: each server owns its
repos, queue and audit; a repo lives on one server; there is no cross-server queue.

## Decided by the user

### Sign-in

- Dex is the identity provider (it can federate to the company's IdP).
- Docker Compose first, built to run on Kubernetes, with Kubernetes manifests and a Helm chart.

### Roles

| Role | Scope | Can do |
|---|---|---|
| **Admin** | Whole server | Everything in every repo, plus: register and remove repos, name Superusers, set capacity, read the whole audit trail |
| **Superuser** | One repo | Everything a Tech lead can, plus: assign Tech leads and Members in that repo, change that repo's settings, read that repo's audit |
| **Tech lead** | One repo | Everything a Member can, plus approvals |
| **Member** | One repo | Add, start, pause, resume, retry and abort work items; answer clarity questions; brainstorm chat |

- Repo roles are **per repo**; Admins can do anything.
- **Approving is for Tech leads** (and the roles above them).

### Work items and starting

- A work item is added by hand or through a backlog sync (on screen only for now).
- Whoever adds it picks how it starts: **manual** (default) or **start automatically on
  capacity**.
- **Buggy** means the tests still failed after the retry limit; the person can **Retry**.
  **Pause** is wanted too.

## My calls (proposed during the conversation, not objected to; check these)

- Each role includes everything the role below it can do.
- Admin comes from a Dex group (`auth.admin_groups`, e.g. `compose-admins`); repo roles are
  stored on the compose server so they change without touching the IdP.
- Admins can approve too, so nothing is stuck while tech leads are away.
- Approvals that need Tech lead: the clarify gate (and every other workflow `gate`),
  approving the brainstorm design summary, and approving or merging the clarity result.
  Answering clarity questions and chatting stay with Members.
- Everyone signed in can **see** every repo read-only; acting needs a role on it.
- A Superuser can't remove the last Superuser of their own repo (an Admin can).
- Capacity: **3 runs at once** by default, Admin-settable. Auto-start picks highest priority
  first (P0, P1, P2), then oldest. Paused runs and runs waiting for a person don't hold a
  slot. Starting by hand doesn't wait for a slot but does count toward it.
- **Pause** stops the run at the end of the step it is in, never mid-step; **Resume**
  continues from the next step.
- **Stopped** covers paused-by-a-person and aborted; an aborted item shows who aborted it and
  the reason.
- **Retry** on a Buggy item starts the fix-and-test loop again with fresh attempts on the same
  branch, keeping the work already done.
- A run that fails for any other reason (engine error, server restart) shows as **Needs
  Attention** with the error, and Retry resumes it from the failed step.
- The audit is kept forever. Admins read all of it, Superusers their repo's, everyone their
  own entries.
- The existing shared token stays, for scripts and the CLI; requests with it act as Admin and
  are recorded as actor `service`.
- Placeholder scores are seeded from the work item id, so they don't change on every refresh.
- Work item ids are `CB-<n>`, one sequence per server.
- **Repo settings** (changed by a Superuser): `test_command` (required before a bug can
  start), `allowed_tools` (what the agent may run unattended, defaulting to the workflows'
  defaults), and the default coding agent. Work items take these from their repo; there are
  no per-item overrides.
- `feat/` and `fix/` are **labels only**, shown on the screen. Branches keep compose's
  `NNN-name` scheme, so the CLI is unchanged.
- **Retry** starts a **new run** on the same feature. For Buggy items that run is a short
  workflow, the converge loop plus the final check, so the earlier steps aren't repeated. For
  other failures Retry resumes the failed run. The item's status comes from its latest run.
- **A start that is refused before a run exists** returns `409` with the reason for a manual
  start. Examples: the repo's clarity foundation hasn't passed, or the feature already has an
  active run. An auto item that is refused goes to Needs Attention with the reason, and the
  scheduler skips it until someone starts it by hand or edits it.
- **Only work item runs count toward capacity.** Brainstorm, clarity and CLI-started runs
  don't, because they are interactive or set up by hand.

## Calls made during the build (after approval; check these)

- **The run inputs the repo settings own are Superuser-only everywhere.** A run's
  `test_command` and `allowed_tools` decide what runs unattended on the server, so passing
  them on `POST /repos/{repo}/runs`, `/builds` or `/runs/{id}/resume` needs the Superuser
  role, not only on work items. Resuming a work item's run always takes the repo's values.
- **Aborting a work item's run through `/runs/{id}/abort` needs a reason**, like the work
  item's own Abort, so the item always shows who aborted it and why.
- **Extra routes:** `POST /repos/{repo}/work-items/{item}/gate` (the clarify gate from the
  work item, for the quick review dialog), `GET`/`PUT /repos/{repo}/settings` (the repo
  settings above), and `auth.public_client_id` (the client id `GET /server` tells apps to
  use).
- **The dashboard window defaults to the last 7 days**, the designs' default.
- **A pause that meets a gate shows Needs Attention.** If a person pauses a run and it then
  stops at an approval gate, it waits for the gate's decision rather than showing Stopped:
  the gate is the more urgent thing to act on, and approving it continues the run.
- **Capacity in the Helm chart** is the server's starting capacity (`server.capacity` in
  `config.yml`); an Admin's change through `PUT /server/settings` takes precedence once made.

## How it works

### Authentication

New `auth` section in `config.yml` (all optional; with no `auth.issuer` the server behaves as
today):

```yaml
auth:
  issuer: https://dex.example.com          # Dex issuer URL
  client_ids: [compose-desktop, compose-web]  # accepted token audiences
  admin_groups: [compose-admins]
  groups_claim: groups                     # default
server:
  cors_origins: [https://compose.example.com]
```

- Clients (desktop, web) sign in to Dex themselves with the authorization-code flow and PKCE,
  then send `Authorization: Bearer <id token>`. The server never handles passwords.
- The server checks the token's signature against the issuer's JWKS (fetched from
  `/.well-known/openid-configuration`, cached), `iss`, `aud` ∈ `client_ids`, and `exp`.
- The person is identified by the token's `sub` (+ issuer); `email` and `name` are stored for
  display. On first sign-in a `users` row is created; each request updates `last_seen`.
- Admin = token groups intersect `admin_groups`, re-evaluated on every request.
- Requests carrying the shared token act as actor `service` with Admin rights.
- With Dex configured, the `by` fields in brainstorm and clarity bodies are ignored and the
  signed-in person's name is recorded; `started_by` on runs is the signed-in person.
- `GET /server` (no auth) tells a client what it needs to connect: server name, version, the
  issuer and the public client id to use, and whether auth is on. This is how the desktop app
  adds a server by URL.
- `GET /me`: the person, whether they are Admin, and their role in each repo.

### Authorization

- One check function decides `can(person, action, repo)` from the role table above; every
  route calls it. Refusals are `403` with the role needed, e.g.
  `{"detail": "Approving needs the Tech lead role on billing-engine"}`.
- Read routes are open to everyone signed in.
- Existing routes get the matching checks: registering/removing repos → Admin; gate decisions,
  brainstorm approval and clarity approval/merge → Tech lead; starting runs, resume, abort,
  answers, messages → Member.
- Repo roles API: `GET /repos/{repo}/members`, `PUT /repos/{repo}/members/{user}`
  (`{"role": "superuser|tech_lead|member"}`), `DELETE /repos/{repo}/members/{user}`.
  Naming a Superuser needs Admin; Tech leads and Members need Superuser.
- `GET /users`: people who have signed in, for picking members (Superuser or Admin).
- Someone can be added before their first sign-in by email; the role binds on their first
  sign-in.

### Work items

A new `work_items` table. Fields:

| Field | Values |
|---|---|
| `id` | `CB-<n>` |
| `repo_id` | the repo |
| `type` | `feature` (workflow `automated`, branch prefix `feat/`) or `bug` (workflow `bugfix`, `fix/`) |
| `title`, `spec` | text; `spec` is the run's spec input |
| `priority` | `P0`, `P1`, `P2` (default `P2`) |
| `start_mode` | `manual` (default) or `auto` |
| `engine` | `auto` (server default), `claude`, `copilot` |
| `inputs` | `with_constitution`, `with_checklist`, `skip_clarify` booleans |
| `source` | `manual` or `jira` / `azure_devops` / `github` plus `source_key` |
| `created_by`, `created_at` | |
| `feature_id`, `run_ids` | filled once started |

Routes (under `/repos/{repo}/work-items`): list (filter by status, type, search on id/title),
create, get, edit (only while Pending), delete (only while Pending), and the actions
`start`, `pause`, `resume`, `retry`, `abort` (`{"reason": ...}`, reason required).
`POST .../work-items/import` creates work items from selected sample backlog items.
Create accepts `"start": true` for "Create & Start Run".

**Status** is derived, not stored, from the item and its latest run:

| Status | When |
|---|---|
| Pending | not started (manual, or auto and waiting for a slot) |
| Started | run created or running |
| Needs Attention | run paused waiting for a person (gate, clarity question, brainstorm message), or failed for a reason other than "unconverged", or an auto start was refused |
| Stopped | paused by a person, or aborted |
| Completed | run completed |
| Buggy | run failed as unconverged |

Each item also returns: its branch name (once started), the current step and progress (step n of N), cost so far, diff
totals, what it waits for (`gate`, `question`, `message`, with the role needed), and for
Completed items the placeholder scores.

**Buggy needs a runner change:** today the converge loop finishing its 3 rounds with open
tasks left still completes the run. The `automated` and `bugfix` workflows get a final check
after their loops that fails the run with reason `unconverged` when open tasks (or failing
verification, for `bugfix`) remain. **Retry** on a Buggy item reruns the loop with fresh
attempts.

**Pause needs a runner change:** a new `request_pause(run_id, by)` sets a flag the runner
checks between steps; the run then goes to `paused` with `paused_at` the next step and a
`paused_by` marker, so the server can tell a person's pause from a gate. Resume uses the
existing resume path.

### Scheduler

- In the server process. Wakes when a run ends or pauses, when an item is created or set to
  auto, when capacity changes, and every 30 s.
- Slots in use = work item runs in `created` or `running`. While below capacity it starts the next
  `auto` Pending item by priority then age.
- `GET /server/settings` / `PUT /server/settings` (`{"capacity": 3}`), Admin to change.
- Server restart: as today, runs left running are marked failed; their items show Needs
  Attention ("interrupted by a server restart") and can be retried.

### Dashboard

- `GET /repos/{repo}/dashboard?since=&until=`: per status, the total and the features/bugs
  split; total spend in the window (from the existing cost tracking); items needing the
  caller's attention (gates they can approve, questions they can answer).
- `GET /dashboard`: the same summed over every repo, for the project switcher.

### Sample backlog and placeholders

- `GET /repos/{repo}/backlog?provider=jira|azure_devops|github`: a fixed sample list with
  `source_key`, title, type, suggested workflow and coding agent, and `connected` status.
  Responses carry `"sample": true`.
- Placeholder scores on Completed items: merge danger 0–100 with tier, blast radius (service
  count), test matrix (unit, integration, e2e, security/lint pass counts), each with
  `"placeholder": true`.

### Audit

A new append-only `audit` table: `id`, `ts`, `actor_id`, `actor_name`, `action`, `repo_id`,
`work_item_id`, `run_id`, `detail` (JSON), `result` (`ok` or `denied`).

- Written for every change made through the API: sign-in (first sign-in and each new day),
  repo add/remove, role changes, work item create/edit/delete/import, start (by hand or by the
  scheduler, actor `scheduler`), pause, resume, retry, abort, gate decisions, clarity answers,
  approvals and merges, brainstorm messages and approvals, settings changes.
- Refused attempts (403) are recorded with `result: denied`.
- `GET /audit?repo=&user=&action=&since=&until=` (paged), filtered to what the caller may
  see; `GET /audit?format=csv` for export.
- Work item detail includes its own audit entries, the "track everything that was done" view.
- CLI actions on the server machine are not in the audit (they bypass the API); runs they
  start still carry `started_by`.

### Deployment

- `Dockerfile` for the server: compose, git, Node (for `npx skills`), the Claude Code and
  Copilot CLIs; runs `compose serve --host 0.0.0.0`; `$COMPOSE_HOME` on a volume; a non-root
  user.
- `deploy/docker-compose/`: compose + Dex with a sample Dex config (a static test user for
  trying it out, and commented connectors for LDAP, GitHub and a generic OIDC IdP), a `.env`
  example for secrets, and a README.
- `deploy/kubernetes/`: example manifests: namespace, Deployment (1 replica, `Recreate`,
  liveness and readiness on `/health`), PVC, Service, Ingress, ConfigMap, Secret; Dex
  Deployment, config and Service.
- `deploy/helm/compose/`: a chart with values for image, storage, ingress, auth, capacity and
  secrets; Dex as an optional dependency on the official Dex chart (`dex.enabled`), or point
  at an existing Dex.
- Several servers: one release per server sharing one Dex; each registered in Dex as allowed
  for the same clients.
- `docs/deploy.md`: how to deploy, add a server, configure Dex, and rotate secrets.

## Left to the builder

- Library for JWT and JWKS (e.g. `PyJWT[crypto]`) and the caching details.
- Migration numbering, table layouts and indexes beyond the fields listed.
- The exact sample backlog items and placeholder formulas.
- How the final `unconverged` check is expressed in the workflows (a shell step, a new step
  option) as long as the run fails with that reason.
- Whether tests use a local fake issuer (keys generated in the test) — they must not need a
  running Dex.
- Container base image and how the engine CLIs are installed.
