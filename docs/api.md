# HTTP API

`compose serve` serves a JSON API on `http://127.0.0.1:8765` by default. The full OpenAPI
document is served at `/openapi.json` (a copy is in [openapi.json](openapi.json)), with
interactive docs at `/docs`.

Runs started through the API execute inside the server. The server and the CLI share one
store (`~/.compose`), so a run started by either can be followed, answered and resumed by
the other. Stopping the server marks the runs it was executing `failed`; resume them later.

## Authentication and roles

Without `auth.issuer`, the server works as it always has: with `server.token` set in
`~/.compose/config.yml` (or `COMPOSE_API_TOKEN` in the server's environment), every route
except `/health` and `/server` needs `Authorization: Bearer <token>`. Without a token, anyone
who can reach the port can start runs, so keep the default localhost binding unless you set
one. Every request then acts as `local`, with Admin rights.

### Sign-in

With an OpenID Connect issuer (Dex) configured, people sign in:

```yaml
auth:
  issuer: https://dex.example.com              # Dex issuer URL
  client_ids: [compose-desktop, compose-web]   # accepted token audiences
  public_client_id: compose-desktop            # the client id GET /server tells clients
  admin_groups: [compose-admins]               # token groups that make an Admin
  groups_claim: groups                         # default
server:
  name: compose                                # what GET /server calls this server
  cors_origins: [https://compose.example.com]  # browser origins allowed to call the API
  capacity: 3                                  # starting capacity; PUT /server/settings wins
  sample_data: false                           # sample backlogs and scores (--sample-data)
```

Clients sign in to Dex themselves (authorization code with PKCE) and send
`Authorization: Bearer <id token>`. The server checks the token's signature against the
issuer's keys, its issuer, audience (one of `client_ids`) and expiry. A person is known by
the token's issuer and `sub` (user id `<issuer>|<sub>`); their email and name are kept for
display. A person is an Admin while their token's groups include one of `admin_groups`.

A request with `server.token` still works and acts as `service`, with Admin rights (for
scripts). When a person is signed in, the `by` fields of brainstorming and consolidation bodies are
ignored: the person's name is recorded instead, and runs they start carry their name in
`started_by`.

### Roles

| Role | Scope | Can do |
|---|---|---|
| **Admin** | Whole server | Everything in every repo, plus: register and remove repos, name Superusers, read the whole audit trail |
| **Superuser** | One repo | Everything a Tech lead can, plus: assign Tech leads and Members in that repo, change that repo's settings, read that repo's audit |
| **Tech lead** | One repo | Everything a Member can, plus approvals: gate decisions (also `resume` with a `choice`), answering consolidation approval questions, `consolidation/merge` |
| **Member** | One repo | Start, resume and abort runs; start consolidation and builds; answer consolidation questions; brainstorming messages |

Each role includes the ones below it. Everyone signed in can read every repo. The session's
handoff card is not an approval gated by role: any project member (`Action.WORK`) may click
**Start Fidelity Consolidation**, and the click is the approval of the design summary. Only a consolidation
`approval`-kind question keeps its named-approver check.

Every change made through the API writes an audit row (who, what, which repo and run), and
so does every refusal (`result: denied`), and a person's first sign-in each day.

- `401` `{"detail": "sign in required"}` without a token; `{"detail": "invalid token: …"}`
  for an expired, forged or foreign one.
- `403` names the role needed: `{"detail": "Approving needs the Tech lead role on app"}`,
  or `{"detail": "This needs the Admin role"}`.

### Server, me and members

| method and path | what it does |
|---|---|
| `GET /server` | no sign-in: `{name, version, auth: {enabled, issuer, client_id}, sample_data}`, what a client needs to connect; `sample_data` says whether the server serves [sample data](#dashboard-sample-backlog-and-test-matrix) |
| `GET /me` | `{id, name, email, admin, kind, repos: {"<repo>": "<role>"}}`; `kind` is `person`, `service` or `local` |
| `GET /users` | people who have signed in, `[{id, name, email, last_seen}]` (a Superuser of any repo, or Admin) |
| `GET /repos/{repo}/members` | the repo's members, highest role first; `pending` for one added by email who hasn't signed in |
| `PUT /repos/{repo}/members/{user_id or email}` | `{role}` (`superuser`, `tech_lead` or `member`): give a role, replacing an earlier one. The path names a signed-in user's id (from `GET /users`; 404 for an id nobody signed in with) or an email (someone not signed in yet). Superuser; naming a Superuser, or changing a Superuser's role, needs Admin (an Admin may demote the last one). A role given by email goes to the signed-in user with that email only when the identity provider verified it (`email_verified`) and no other verified user has it; otherwise it stays pending and binds when such a user signs in |
| `DELETE /repos/{repo}/members/{user_id or email}` | remove a member. Superuser; 404 when no member matches; 409 for the repo's last Superuser unless an Admin asks |

### Settings

| method and path | what it does |
|---|---|
| `GET /server/settings` | `{capacity, slots_in_use}` (any role); `capacity` is the Admin's value, else `server.capacity` from `config.yml`, else 3 |
| `PUT /server/settings` | `{capacity}`, a whole number from 1 to 50 (422 otherwise). Admin; audited as `server_settings` |
| `GET /repos/{repo}/settings` | `{test_command, allowed_tools, default_engine, feature_workflow, bug_workflow}` (any role) |
| `PUT /repos/{repo}/settings` | any of `{test_command, allowed_tools, default_engine, feature_workflow, bug_workflow}`; fields left out are kept, `test_command: null` clears it; `default_engine` is `auto`, `claude` or `copilot`; `feature_workflow` and `bug_workflow` (default `automated` and `bugfix`) are the workflows the repo's new features and bugs run unless they pick another, each one a work item can run (422 otherwise). Superuser; audited as `repo_settings` with the new values |

A repo's settings feed its work items' runs: `test_command` (a bug can't start without one),
`allowed_tools`, and `default_engine` for items whose engine is `auto`.

## Errors

Errors are JSON `{"detail": "..."}`:

| status | when |
|---|---|
| 401 | missing or wrong token; with sign-in, no token or an invalid one |
| 403 | the caller's role doesn't allow it (the detail names the role needed) |
| 404 | unknown repo, workflow, feature, run or step |
| 409 | the feature already has an active run; the repo already has an active foundation run (a consolidation run, or a brainstorming running, paused or failed); the run is in the wrong state (e.g. resuming a completed run, answering a gate it is not waiting at); the pre-run check refused a feature run (see below); a consolidation merge is still pending; no brainstorming session is waiting for a message, or a message is already queued for it |
| 422 | missing or invalid inputs, an invalid workflow, an unknown engine, a bad query value, an invalid consolidation answer, `mode: interactive`, a blank brainstorming message or `by`, an unknown field in a brainstorming body |

When the [pre-run check](consolidation.md#compose-build) refuses a feature run (`POST
/repos/{repo}/runs` or `/builds`), the 409 body lists each problem with its fix:

```json
{
  "detail": "The consolidation foundation doesn't pass (or changed since it was validated). Fix: compose consolidation validate",
  "problems": [
    {"message": "The consolidation foundation doesn't pass (or changed since it was validated).",
     "fix": "compose consolidation validate"}
  ]
}
```

A run that starts returns 202 with the run brief plus `run_id` and `warnings`: the pre-run
check's warnings (for example "No consolidation foundation: building on a guessed constitution…"),
empty when there are none. For consolidation runs the only one is the draft design summary warning (see [Brainstorming](consolidation.md#how-consolidation-uses-the-summary)).

## Routes

| method and path | what it does |
|---|---|
| `GET /health` | `{status, version, active_runs}` |
| `GET /repos` | registered repos |
| `POST /repos` | `{path}` or `{url}`, optional `name`: register or clone (201) |
| `GET /repos/{repo}` · `DELETE /repos/{repo}?force=&delete_clone=` | show · unregister |
| `GET /workflows` · `GET /workflows/{id}` | the server's workflows, shared by every repo: built-in and installed in `$COMPOSE_HOME/workflows` (no repo's own), with the same fields as below · one's definition |
| `GET /repos/{repo}/workflows` | built-in and installed workflows, the server's and the repo's own (`.compose/workflows`, which shadow a server one with the same id); `work_item: true` on those a work item can run (a feature workflow with a required string input for the spec, not `brainstorming`, `brainstorming-check`, `consolidation`, `consolidation-validate` or a `-retry` one, and not shadowed) |
| `GET /repos/{repo}/workflows/{id}` | definition (with `stages`, null when the workflow declares none, see [Stages](workflow-reference.md#stages)) and effective hooks |
| `GET /repos/{repo}/features` | features with run counts |
| `GET /repos/{repo}/features/{feature}` | paths, which spec files exist, worktree, runs, totals |
| `POST /repos/{repo}/runs` | `{workflow, feature?, inputs}`: start a run (202, with the pre-run check's `warnings`). `test_command` or `allowed_tools` in `inputs` needs the Superuser role (they are the repo's settings), as on `/builds` and `/runs/{run}/resume` |
| `GET /runs?repo=&feature=&status=&since=&limit=` | root runs, newest first, with cost |
| `GET /runs/{run}` | status, current step, `waiting` (the gate or questions step it's paused at; at a questions step, `waiting.questions` lists the pending questions it waits for; a brainstorming session waiting for a message has `waiting.kind: "message"`, see [Brainstorming](#brainstorming)), every step, totals, `worktree` (the consolidation worktree for repo-scoped runs) |
| `GET /runs/{run}/steps/{exec_id}` | one step execution: totals, hooks, files, actions |
| `GET /runs/{run}/trace?step=` | actions per step, hooks nested |
| `GET /runs/{run}/changes?step=` | files and lines per step |
| `GET /runs/{run}/events?after=&limit=` | the event log, paged |
| `GET /runs/{run}/events?stream=true` | the event log as Server-Sent Events |
| `POST /runs/{run}/resume` | `{inputs?, choice?}`: continue a paused or failed run (202). A work item's run keeps the repo settings' `test_command` and `allowed_tools`, whatever `inputs` says |
| `POST /runs/{run}/gates/{step}` | `{choice}`: answer the waiting gate and resume (202) |
| `POST /runs/{run}/abort` | `{reason?}`: abort. A work item's run needs a `reason` (422 without one), shown on the item with who aborted it |
| `GET /dashboard?since=&until=` · `GET /repos/{repo}/dashboard?since=&until=` | work item counts per status, spend and the items waiting for you, see [Dashboard](#dashboard-sample-backlog-and-test-matrix) |
| `GET /repos/{repo}/backlog/providers` | built-in provider options and configured REST web hooks |
| `GET /repos/{repo}/backlog?provider=` | live REST web hook backlog, or a **sample** backlog when sample data is on |
| `POST /repos/{repo}/work-items/import` | `{provider, source_keys, start_mode?}`: create work items from the selected backlog (201) |
| `GET /audit?repo=&user=&action=&work_item=&since=&until=&limit=&before=&format=` | the audit trail, see [Audit](#audit) |
| `GET /costs?repo=&feature=&run=&group_by=&from=&to=` | totals grouped by `step`, `run`, `feature`, `repo` or `day` |

Response bodies have the same shape as the matching CLI command's `--json` output.

## Work items

A work item is a unit of work in one repo: a `feature` (runs the `automated` workflow, branch
label `feat/`) or a `bug` (runs `bugfix`, label `fix/`). Ids are `CB-<n>`, one sequence per
server. Everything is under `/repos/{repo}/work-items`; viewing needs no role, changing needs
Member, and the gate needs Tech lead. Every change writes one audit row (`work_item_create`,
`_edit`, `_delete`, `_start`, `_pause`, `_resume`, `_retry`, `_abort`, `_gate`, `_archive`,
`_unarchive`) carrying the
item's key, and the run's id when there is one.

| method and path | body | what it does |
|---|---|---|
| `GET ""?status=&type=&q=` | | items, newest first; `q` matches the key or the title (any case) |
| `POST ""` | `{type, title, spec, priority?, start_mode?, queued?, engine?, workflow?, inputs?, start?}` | create (201); `queued: true` adds it to the queue; `start: true` also starts it |
| `GET /{item}` | | the item plus `audit`, its audit entries newest first |
| `PATCH /{item}` | any of the create fields | edit a pending item |
| `DELETE /{item}` | | delete a pending item |
| `POST /{item}/start` | | start a pending item |
| `POST /{item}/pause` · `/resume` | | pause at the end of the current step · continue a run a person paused |
| `POST /{item}/retry` | | buggy or blocked: a new run on the item's feature of `<workflow>-retry` when the repo has that workflow (`automated-retry`, `bugfix-retry`), else of the item's workflow again; failed otherwise (a restart included): resume from the failed step |
| `POST /{item}/abort` | `{reason}` | abort; a blank reason is 422 |
| `POST /{item}/archive` · `/unarchive` | | archive a pending, queued or stopped item · restore its original status; archived items must be unarchived before editing, deleting, starting or resuming |
| `POST /{item}/remove-from-queue` | | take an unstarted queued item out of the queue, leaving it pending and manually startable; 409 if no longer queued |
| `POST /{item}/gate` | `{choice, note?}` | answer the gate its run waits at; `note` goes in the audit detail |
| `GET /{item}/files` | | the files the item changed: `{branch, base, source, files: [{path, old_path, status, added, removed}], totals}`. Its branch against where the branch started (the oldest entry of its reflog, else its merge base with the default branch), read from its worktree while it has one (`source: "worktree"`, uncommitted edits and new files included), else from the branch's last commit (`"branch"`); `status` is git's letter (`A`, `M`, `D`, `R`…), `added`/`removed` null for a binary file; no files and `source: null` before the first run |
| `GET /{item}/files/content?path=` | | one of those files: `{path, source, size, binary, truncated, text}`, UTF-8 text cut at 512 KB (`truncated`), no text for a binary file; a deleted file as it was at the base (`source: "base"`). 422 for a path outside the project or in `.git`, 404 for no such file |

Fields: `priority` is `P0`, `P1` or `P2` (default `P2`); `start_mode` is `manual` (default) or
`auto`; `queued` is independent of start mode (defaults to true for `auto`, false for `manual`).
Only queued `auto` items start when capacity permits; `engine` is `auto` (default), `claude` or `copilot`; `workflow` is the workflow the
item runs, one with `work_item: true` in `GET /repos/{repo}/workflows` (422 for any other),
by default the repo's `feature_workflow` or `bug_workflow` setting (out of the box `automated`
and `bugfix`; changing a pending item's `type` moves it to the new type's default unless it had
chosen another workflow); the item's spec
goes in the workflow's first required string input (`spec`, or `report` for `bugfix`).
`inputs` holds the boolean `with_checklist`, passed when the workflow declares it (the
`automated` workflow's `with_constitution` and `skip_clarify` are for `compose run`; switches
stored on older items other than `with_checklist` are ignored). An item's body adds `key`,
`label`, `status`, `queued`, `archived` (a reversible visibility flag), `reason`, `verification` (the latest run's checklist report, if any, including blocked tasks and next actions), `waiting_for` (`{kind, step_id, role}`), `run_id` (the latest
run), `run_status` (that run's status: `created`, `running`, `paused`, `failed`, `completed` or
`aborted`; null before the first run), `branch`, `current_step`, `progress` (`{step, of}`), `cost_usd` and `diff`
(`{files, added, removed}`), summed across every run's step executions (a file changed in
multiple steps counts multiple times). This activity total can differ from the net branch
diff returned by `GET /{item}/files`.

Bad input is 422; an action the status doesn't allow (editing a started item, starting twice,
retrying a running one) is 409. If `start: true` is refused (for example a bug whose repo has no
test command), the item stays pending and the 201 body carries `"start_error": "<message>"`.

| status | when |
|---|---|
| `pending` | not started and not queued |
| `queued` | not started and queued |
| `started` | its run is created or running |
| `needs_attention` | the run waits at a gate, a question or a message; failed for any reason but unconverged (a server restart included: `reason` is "interrupted by a server restart"); or an automatic start was refused |
| `stopped` | paused by a person, or aborted (`reason` says who and why) |
| `completed` | the run completed with successful verification (if required) |
| `blocked` | a completed run has unchecked tasks, all explicitly reported as blocked on prerequisites; resolve them, then retry verification |
| `buggy` | a completed run has unchecked tasks not all reported as blocked (`automated`), or the run failed at `converged-check` (older runs or `bugfix`) |

Archive does not change the derived status, run history or spend. The queue hides archived
items by default and offers an Archived filter for finding and unarchiving them.

### Capacity and the scheduler

Capacity (`GET`/`PUT /server/settings`; until an Admin sets it, `server.capacity` in
`config.yml`, default 3) caps how many work item runs may be
`created` or `running` at once; those are the slots in use. Paused runs (at a gate, a question
or by a person) don't hold a slot. The scheduler starts unarchived `auto` items that are `queued`, by
priority (`P0` first) and then age, while a slot is free. It looks every 30 seconds, and at once
when a run ends, an item is created, edited, unarchived, started or retried by hand, or capacity changes.
Its starts are audited as `work_item_start` by `scheduler`, with detail `{"auto": true}`, and
the run's `started_by` is `scheduler`. Starts by hand don't wait for a slot.

If the scheduler's start is refused (for example a bug whose repo has no test command), the
item becomes `needs_attention` with the refusal as its `reason` (and `start_error`), and the
scheduler moves on to the next item. It doesn't try that item again until a person edits it
or starts it by hand, which clears the refusal.

```sh
curl -s -X POST $API/repos/shop/work-items -H 'content-type: application/json' \
  -d '{"type": "feature", "title": "Wishlist", "spec": "Customers can save products", "start": true}'
# {"key": "CB-1", "status": "started", "run_id": "run_…", …}
curl -s $API/repos/shop/work-items?status=needs_attention | jq '.[] | {key, reason, waiting_for}'
curl -s -X POST $API/repos/shop/work-items/CB-1/gate -H 'content-type: application/json' \
  -d '{"choice": "approve", "note": "Reviewed the plan"}'
```

## Dashboard, sample backlog and test matrix

`GET /dashboard` covers every repo, `GET /repos/{repo}/dashboard` one. Both take `since`
(inclusive) and `until` (exclusive) as ISO datetimes; the default window is the last 7 days
ending now. Viewing needs no role.

```json
{"counts": {"pending": {"total": 2, "features": 1, "bugs": 1}, "queued": {...}, "started": {...}, "stopped": {...},
            "needs_attention": {...}, "completed": {...}, "blocked": {...}, "buggy": {...}, "archived": {...}},
 "spend_usd": 1.25,
 "attention": [{"key": "CB-4", "status": "needs_attention", "waiting_for": {"kind": "gate", "role": "tech_lead"}, "...": "..."}]}
```

`counts` has all derived statuses plus an `archived` bucket (zero when empty). Older
servers may omit `blocked`; the app treats that single missing count as zero until the
server is upgraded. Other missing status counts remain invalid responses. Archived
items count only in that bucket and do not appear in `attention`. `spend_usd` is the cost of work done in
the window on those repos. `attention` lists the `needs_attention` and `blocked` items the caller can act on:
those waiting for a role they hold (a gate needs Tech lead, a question or message needs
Member), and those waiting for nobody in particular (a refused start, a failed run) for any
member of the repo. An admin sees all of them.

`GET /repos/{repo}/spend` takes the same `since` and `until` window as the project
dashboard and breaks that project's spend down by root run:

```json
{"spend_usd": 0.95, "brainstorming_usd": 0.34, "consolidation_usd": 0.29,
 "work_items_usd": 0.28, "other_usd": 0.04}
```

Work items include all their runs and retries, even when archived. Other is any
project run not owned by a work item or a Brainstorming/Fidelity consolidation
workflow; all five amounts use the dashboard's step-cost accounting and date window.

**Built-in and REST web hook sources.** Jira, Azure DevOps and GitHub remain available as
provider options. They show made-up issues only when sample data is explicitly enabled; otherwise
their backlog is empty and import returns 409. Servers can add REST web hooks in
`server.backlog_hooks` in `$COMPOSE_HOME/config.yml`:

```yaml
server:
  backlog_hooks:
    - id: planning
      name: Planning API
      url: https://planning.example.com/api/issues
      token_env: PLANNING_API_TOKEN
      items_path: issues
      fields:
        source_key: key
        title: summary
        type: kind
        spec: description
```

Each hook makes a server-side HTTPS GET, optionally with a bearer token from the named
environment variable. The endpoint must return a JSON array at `items_path`. Dot-separated
`fields` map each issue's source key, title, type (`feature` or `bug`), and spec; `engine` may
also be mapped and otherwise defaults to `auto`. URLs cannot contain credentials, redirects are
not followed, request timeouts are 10 seconds, and responses are limited to 5 MiB and 500 issues.
The configuration is server-trusted; hook requests require the repo's work permission.

`GET /repos/{repo}/backlog/providers` lists all built-in options and configured hooks.
`POST /repos/{repo}/work-items/import` (needs the Member role) takes
`{"provider", "source_keys": [...], "start_mode"?}` and creates one work item per key, with
`source` set to the source kind (`rest` for a web hook) and `source_key` to the key. A key that
isn't in that provider's backlog is 422 and nothing is created. One `work_item_import` audit row
is written per call, with detail `{provider, source_keys}`, and each item gets its own
`work_item_create` row (with its `work_item_id`, detail `{source, source_key, "import": true}`).

**Sample test matrix.** With sample data on, a `completed` work item's view carries
`scores` with `"placeholder": true` and `tests` (`unit`, `integration`, `e2e` and
`security_lint`, each as `{passed, total}`), also marked `"placeholder": true`. These counts
are made up and seeded by item id. No merge or blast-radius score is fabricated. Items in
any other status, and every item without sample data, have no `scores`.

**Current change assessment.** `GET /repos/{repo}/work-items/{key}/change-assessment`
requires view access and evaluates the current branch on demand, independently of any
selected run. It is not calculated for work-item list or dashboard requests.

```json
{
  "version": 1, "as_of": "2026-12-07T10:00:00Z",
  "merge": {
    "status": "diverged", "target_branch": "main",
    "target_sha": "<commit SHA>", "feature_sha": "<commit SHA>",
    "trial": "clean", "conflicting_paths": [],
    "uncommitted_changes": false,
    "reason": "Default branch advanced; Compose requires a fast-forward"
  },
  "blast_radius": {"status": "unknown", "reason": "No deployable mapping configured"},
  "production_disruption": {
    "status": "unknown", "reason": "No linked deployment and production telemetry"
  }
}
```

`merge.status` is `fast_forward`, `diverged`, `already_integrated` or `unknown`.
`merge.trial` is `clean`, `conflicts`, `not_needed` or `unknown`. A clean trial on
diverged commits does **not** make a branch mergeable under Compose's fast-forward-only
policy. The trial uses committed snapshots only: `uncommitted_changes` flags staged,
unstaged or untracked work in the feature checkout, and is `null` when no checkout can
be inspected. A missing branch/ref gives `unknown` with an explicit reason and null
SHA; an operational Git failure returns 503 with a diagnostic. The assessment does not
check CI, reviews, service topology, deployments, or production health.

## Audit

`GET /audit` returns the audit trail, newest first.

Who sees what: an **Admin** sees every entry. Anyone else sees their own entries (in any
repo) plus every entry of the repos where they are **Superuser**. Entries with no repo
(`sign_in`, `server_settings`) are therefore visible to Admins and to the person who made them.

| query | meaning |
|---|---|
| `repo` | one repo (id or name): all of its entries for an Admin or a Superuser there, only the caller's own entries in it for anyone else |
| `user` | actor id (a person's id, `service`, `local` or `scheduler`) |
| `action` | an exact action, e.g. `work_item_gate` or `denied:approve` |
| `work_item` | a work item key, `CB-<n>` |
| `since`, `until` | timestamps, both inclusive |
| `limit` | 1 to 500, default 100 |
| `before` | an entry id: only older entries (the previous page's `next`) |
| `format` | `json` (default) or `csv` |

```
{"entries": [{"id": "aud_…", "ts": "2026-11-27T09:30:00.000000Z", "actor_id": "…",
              "actor_name": "Alice", "action": "work_item_start", "repo_id": "…",
              "work_item_id": "CB-3", "run_id": "run_…", "detail": {}, "result": "ok"}],
 "next": "aud_…"}
```

`next` is the id of the last entry when a full page came back, else `null`. With
`format=csv` the same cursor is the `X-Next-Before` response header (absent on the last page), so
an export of any size is read page by page with `before`; the page is sent as `text/csv` with `Content-Disposition: attachment;
filename="compose-audit.csv"` (columns `id, ts, actor_id, actor_name, action, repo_id,
work_item_id, run_id, result, detail`); cells that start with `=`, `+`, `-`, `@`, a tab or a
carriage return get a leading `'` so spreadsheets do not read them as formulas.

Audited actions: `sign_in` (first sign-in each UTC day), `add_repo`, `remove_repo`,
`server_settings`, `repo_settings`, `member_set`, `member_remove`, `start_run`, `resume_run`,
`abort_run`, `decide_gate`, `start_brainstorming`, `reset_brainstorming`, `brainstorming_message`,
`document_upload`, `start_consolidation`
(also written when the session's **Start Fidelity Consolidation** starts one: detail `{mode,
after_handoff}`), `start_consolidation_refused` (that start was refused: detail `{mode,
after_handoff, error}`, on the brainstorming session's run), the session's `session_message`,
`session_message_cancel`, `session_send_now`, `session_stop`, `session_new`, `session_restore`,
`session_retry`, `session_answer` and `session_handoff`,
`consolidation_answers`, `consolidation_merge`, `consolidation_validate`, `start_build`, `work_item_create`,
`work_item_edit`, `work_item_delete`, `work_item_start`, `work_item_pause`,
`work_item_resume`, `work_item_retry`, `work_item_abort`, `work_item_gate`,
`work_item_import`, and `denied:<action>` (`view`, `work`, `approve`, `manage_members`,
`repo_settings`, `admin`) with `result: "denied"` for each refusal.

## Session

The foundation conversation: one continuous, server-side **session** per project, shared by
every member, in which Brainstorming and Fidelity Consolidation are chapters. The app's Brainstorming page
is a client of these routes; the [CLI](cli.md#consolidation-and-build) posts into the same thread.
See [The foundation session](consolidation.md#the-foundation-session) for how it behaves.

Every route is under `/repos/{repo}`. Reads need `view`; every write (send, answer, decide the
handoff, stop, new, restore, retry) needs the project work role, `Action.WORK`, and is audited.

| method and path | body | response |
|---|---|---|
| `GET /session` | query `before_seq?` | the active session, created on first read: `{session, items, has_more, state}`: the newest page of items in `seq` order (or the page before `before_seq`), and the header state |
| `GET /session/stream` | query `after_seq?`, `version?` | SSE of `item_added`, `item_updated` and `state_changed`, resumable by `seq` and the session `version`; ends when the client disconnects, and when the session is archived (New session, Restore): reconnect to follow the new active session |
| `POST /session/messages` | `{text?, attachments?: [str]}` | 202 `{item}`. Appends a person's message (the text may be empty when files are attached; 422 for neither). Delivered at once when no foundation run is working (a Brainstorming turn, or a note to a paused Fidelity Consolidation); otherwise stored with `delivery: "queued"` and delivered with any others as one turn, in arrival order, when the run is free |
| `DELETE /session/messages/{item_id}` | — | `{item}` with `delivery: "cancelled"`. Only the sender (the same signed-in person, not just the same name), only while queued (403, 409) |
| `POST /session/messages/{item_id}/send` | — | 202. **Send now**: deliver the queued messages, continuing a stopped or failed run |
| `POST /session/questions/{item_id}/answer` | `{values?: [str], other?: str}` | `{item, resumed_run}`. Answers a question card; a Brainstorming answer is posted into the thread as the person's reply, a Fidelity Consolidation answer is written to `.consolidation/questions.yml` and the run resumes when its last blocking question is answered. Approval-kind cards keep their approver role check (403 for anyone else); 409 for an answered or obsolete card; 422 for an option the card does not offer |
| `POST /session/handoff/{item_id}` | `{choice: "start" \| "keep_talking"}` | `{item, run_id}`. Decides the **Ready for Fidelity Consolidation?** card; any project member, and the click is the approval. `start` records the design-summary approval (credited to whoever clicked), completes the brainstorming and starts Fidelity Consolidation; `keep_talking` lets the Brainstorming go on. 404 for no such card, 409 when it is already decided or the brainstorming no longer waits for it |
| `POST /session/stop` | — | the run brief. Stops the working foundation run without discarding it (the turn is interrupted and the run fails, resumable; between steps it pauses). The thread stays and queued messages stay queued. 409 when nothing is working |
| `POST /session/retry/{run_id}` | — | 202, the run brief. Reruns the same failed foundation run from the step that failed. For a brainstorming session whose handoff **Start** could not start Fidelity Consolidation (a failed `run_status` with `fidelity_start`), starts it again. 404, 409 (not failed, or another foundation run is active) |
| `POST /session/new` | — | the new, empty active session. Archives the current one (readable in History; its queued messages are cancelled). A brainstorming session that is not working (waiting for a message or its handoff, stopped or failed) is aborted, and its unapproved design summary archived beside its run and removed. 409 while a foundation run is working or a Fidelity Consolidation is in progress |
| `GET /sessions` | — | the history, newest first: `[{id, status, created_at, archived_at, items, first_message}]` |
| `GET /sessions/{session_id}` | query `before_seq?` | one session, read-only when archived |
| `POST /sessions/{session_id}/restore` | — | the restored session, now the active one; the current one is archived (its queued messages cancelled), and a brainstorming session that is not working is aborted, as for New session. 404, 409 (not archived, a foundation run is working, or a Fidelity Consolidation is in progress) |

Items are append-only and ordered by a per-session `seq`. Their `kind` is `chapter_started`,
`message`, `reply`, `activity`, `question`, `handoff`, `run_status` or `closing`. Only a
question's `answer` and `obsolete`, an activity's `state` and `detail`, a handoff's `decision`,
a message's `delivery` and a Fidelity Consolidation `chapter_started`'s `documents` change in place,
and each change bumps the session `version`. A question's `select` is `single`, `multiple` or
`text`; a message's `delivery` is `queued`, `sent` or `cancelled`.

The header `state` is `{chapter, state, activity_label, queued, ...}` with `chapter` one of
`brainstorming`, `fidelity_consolidation` or `null`, and `state` one of `idle`, `working`,
`waiting_for_you`, `done` or `failed`. While a Fidelity Consolidation runs, its `chapter_started`
item carries `documents: [{path, state}]` (`updating`, then `changed` or `added`), which the
app's Documents rail shows as badges and as a diff against the published version.

```bash
API=http://127.0.0.1:8765
curl -s -X POST $API/repos/shop/session/messages -H 'content-type: application/json' \
  -d '{"text": "A wishlist service for our shop"}'
curl -s $API/repos/shop/session | jq '.state'
# {"chapter": "brainstorming", "state": "waiting_for_you", ...}

# when a handoff card is waiting, its id is in the thread:
curl -s -X POST $API/repos/shop/session/handoff/$CARD -H 'content-type: application/json' \
  -d '{"choice": "start"}'
```

## Brainstorming (deprecated routes)

The routes below are **deprecated** (marked so in [OpenAPI](openapi.json)); the app no longer
uses them. They stay for the CLI and older clients, and a brainstorming they start still posts
into the active session's thread. New clients use the [session routes](#session). A
brainstorming paused at its handoff card waits for the card's decision, not a message: `POST
/repos/{repo}/brainstorming` (with or without a message) and `…/brainstorming/messages` answer 409 naming
`POST /repos/{repo}/session/handoff/{item_id}`.

The optional first phase, [Brainstorming](consolidation.md#brainstorming), over HTTP: a client sends one
message at a time and streams the replies. Interactive mode needs a person in a Claude Code
session, so the API offers the tracked conversation only.

| method and path | body | response |
|---|---|---|
| `POST /repos/{repo}/brainstorming` | `{sources?: [str], message?: str, by?: str, then_consolidation?: bool (ignored), consolidation_mode?: "mixed" \| "auto" (ignored)}` | 202, the run brief with `run_id` and `warnings` (always empty). Starts a brainstorming session, with `message` as the person's opening idea, sent with the skill on turn 1; `by` (default the git user) is who starts the run and says it. `then_consolidation` and `consolidation_mode` are accepted and ignored (kept so older clients are not refused): Fidelity Consolidation no longer starts by itself when a brainstorming completes, but from the session's handoff card (**Start Fidelity Consolidation**). With a paused or failed brainstorming, continues it instead: a failed one reruns its failed turn, and `message` (by `by`, default the git user) is the next turn. 409 while another foundation run is active, or the brainstorming is running. Unknown fields (such as `mode`) give 422 |
| `POST /repos/{repo}/brainstorming/reset` | `{then_consolidation?: bool}` (ignored; kept for older clients) | 202, `{run_id: null, reset_from}` (the brainstorming it cleared, or null). Member. Clears the brainstorming and starts nothing: the next `POST /repos/{repo}/brainstorming` starts the fresh one with the person's opening message . It first waits briefly for a just-aborted turn to return, then refuses with 409 if any Foundation workflow holds the repo lock; otherwise it archives the current brainstorming session's unapproved working summary beside that run, then deletes the active unapproved summary (but leaves an approved one untouched), keeps prior run records, and audits the operation as `reset_brainstorming`. Until the next brainstorming starts, `GET /repos/{repo}/brainstorming/messages` returns `[]`. Unknown fields give 422 |
| `POST /repos/{repo}/brainstorming/restore` | `{run_id: str}` | 202, the linked continuation run brief with `run_id` and `warnings`. Member (`Action.WORK`). The selected run must be a completed or aborted root brainstorming in this repo; unknown, nested, other-repo, or non-brainstorming runs return 404, and a non-terminal brainstorming returns 409. The server reserves the Foundation lock through archiving, draft restoration and run creation; a conflicting Foundation run returns 409 without changing the working summary. The new root run links to the exact selected run through `restored_from_run_id`, preserving its inputs; restoring the same run more than once creates independent branches. The prior run is never reopened or modified. The current unapproved summary is archived before switching. A saved provider session is reused when supported; otherwise the saved transcript seeds a fresh provider conversation and a warning is returned. A missing or stale draft snapshot also returns a warning; approved work is never rolled back. If the operation fails, the current working summary is restored and the request can be retried. Unknown fields give 422 |
| `GET /repos/{repo}/brainstorming` | — | `{summary, active_run, turn, accounted, cleared}`, as `compose brainstorming status --json` (below). No model call |
| `GET /repos/{repo}/brainstorming/messages` | — | the conversation of the active brainstorming, else the latest one, in order, including its restored ancestors: `[{turn, from: "person" \| "agent" \| "compose", by?, text, at}]` (an opening message is turn 1's person message, by the run's starter, or `by` when given; a fix turn's request is `from: "compose"`, with no `by`) |
| `POST /repos/{repo}/brainstorming/messages` | `{message: str, by: str}` | 202 `{run_id, turn}`, where `turn` is the turn the message starts; the turn then runs in the background. 409 `No brainstorming session is waiting for a message` when none is paused for one (none, or it is running). 422 for a blank `message` or `by`, or an unknown field |

A brainstorming session waiting for a message shows it in `GET /runs/{run}`. `turn` is the last turn that
finished, `reply` its last message; the next message starts turn `turn + 1`:

```json
{"status": "paused",
 "waiting": {"step_id": "talk", "kind": "message", "turn": 3,
             "reply": "Who will run this: just you, or the whole team?", "...": "..."}}
```

`GET /repos/{repo}/brainstorming`:

```json
{
  "summary": {"exists": true, "status": "approved", "revision": 2,
              "approved_by": "Ana Silva", "approved_at": "2026-11-26T10:00:00+00:00",
              "recorded": true, "revising": false,
              "items": {"G": 4, "N": 2, "A": 1, "C": 3, "D": 2, "O": 1}},
  "active_run": null,
  "turn": null,
  "accounted": false
}
```

`recorded` is true once compose recorded the approval (only then does consolidation use the
summary); `revising` is true while a revision is in progress in `design-summary.next.md`;
`items` counts the items that aren't withdrawn. Without a consolidation branch, `summary` is
`{"exists": false}`. The same
object is the `brainstorming` key of `GET /repos/{repo}/consolidation`.

- **A failed brainstorming session** (the engine failed, the server stopped) takes a message too: the
  failed turn is rerun first, and the message is queued for the turn after it (the 202's
  `turn`). The queued message survives the rerun failing again. A second message while one is
  queued gets 409, naming the queued text. A queued message no turn took when the run completes
  or is aborted is dropped, with a `queued_message_dropped` event in its log.
- **compose owns `revision`, `approved_by` and `approved_at`**: a turn that changes them gets
  them put back (`design_fields_restored`), and during a revision a change to the recorded
  `design-summary.md` is undone (`recorded_summary_restored`). A brainstorming session that runs out of
  turns (500) without a recorded approval fails; abort it and start another.
- **Replies stream** through `GET /runs/{run}/events?stream=true`: each turn's
  `person_message` and `agent_reply` events, and the stream ends when the run pauses for the
  next message (`run_paused`); reconnect after sending it.

```bash
API=http://127.0.0.1:8765
RUN=$(curl -s -X POST $API/repos/shop/brainstorming -H 'content-type: application/json' \
  -d '{"message": "A wishlist service for our shop"}' | jq -r .run_id)

curl -s $API/runs/$RUN | jq '.waiting | {turn, reply}'
curl -s -X POST $API/repos/shop/brainstorming/messages -H 'content-type: application/json' \
  -d '{"message": "Signed-in customers only", "by": "Rui Costa"}'
# {"run_id": "run_…", "turn": 2}

# … until the reviewed summary is waiting for the handoff decision, then decide it
# with the session route (the click is the approval): POST /repos/shop/session/handoff/{item}
curl -s $API/repos/shop/brainstorming | jq '.summary | {status, revision, approved_by}'
```

## Fidelity Consolidation and build

The two later phases of [Fidelity Consolidation and build](consolidation.md), over HTTP.
Interactive consolidation needs a person in a Claude Code session, so the API offers `mixed` and
`auto` only.

The paths from before the rename, `/repos/{repo}/clarity…` and `/repos/{repo}/brainstorm…`,
answer exactly as `/repos/{repo}/consolidation…` and `/repos/{repo}/brainstorming…` do, and are
marked deprecated in [OpenAPI](openapi.json). Response fields use the new names
(`brainstorming`, `then_consolidation`, `consolidation_mode`); the old field names are not
returned.

| method and path | body | response |
|---|---|---|
| `POST /repos/{repo}/consolidation` | `{sources?: [str], mode?: "mixed" \| "auto"}` (default `mixed`) | 202, the run brief with `run_id` and `warnings` (the draft design summary warning, when the summary isn't recorded). A recorded design summary is passed first. 409 while another foundation run is active (a consolidation run running or paused, or a brainstorming running, paused or failed); 422 for `interactive` |
| `GET /repos/{repo}/consolidation` | — | the consolidation status, as `compose consolidation status --json` (below). No model call |
| `GET /repos/{repo}/consolidation/questions?include_answered=true` | — | the pending questions by default; with `include_answered=true`, all non-obsolete questions in the order they're asked, including recorded answers: a list of question objects (the fields of [the questions file](consolidation.md#the-questions-file)) |
| `POST /repos/{repo}/consolidation/answers` | `{answers: {id: answer}, by: str, resume?: bool = true}` | `{recorded: [id], resumed_run: id \| null}`. All or nothing: any invalid answer (unknown or answered question, not one of the options, an approval from someone other than its approver) gives 422 and records nothing. With `resume`, the paused consolidation run is resumed when nothing it asked is still pending (approvals aside) |
| `POST /repos/{repo}/consolidation/validate` | — | 202, the brief of a `consolidation-validate` run |
| `POST /repos/{repo}/consolidation/merge` | — | `{merged: true}`, or 409 `{detail, merged: false, pending_reason}` |
| `POST /repos/{repo}/builds` | `{spec: str, workflow?, feature?, inputs?}` | 202, the run brief with `run_id` and `warnings`; 409 with `problems` when the pre-run check refuses. `spec` fills the workflow's first required string input (`spec` for the built-ins); don't also put it in `inputs` |

`GET /repos/{repo}/consolidation`:

```json
{
  "repo": "shop",
  "started": true,
  "branch": "consolidation",
  "worktree": "/home/me/.compose/worktrees/shop/consolidation",
  "documents": {"goal/problem.md": "complete", "product/prd.md": "draft"},
  "fingerprint": "3f9c…",
  "verdict": {"result": "FAIL", "incomplete": 1, "fingerprint": "3f9c…",
              "run_id": "run_…", "at": "2026-11-23T10:00:00+00:00", "current": true},
  "questions": {"pending": 2, "holding": 1, "ids": ["Q-007", "Q-012"]},
  "constitution": {"fingerprint": "3f9c…", "current": true},
  "coverage": {"settled": 31, "inferred": 18, "needs-person": 4, "not-applicable": 2},
  "active_run": {"id": "run_…", "status": "paused", "...": "..."},
  "brainstorming": {"summary": {"exists": false}, "active_run": null, "turn": null, "accounted": false},
  "build": {"ok": false, "warnings": [],
            "problems": [{"message": "Fidelity Consolidation is in progress on branch `consolidation` and hasn't passed yet.",
                          "fix": "compose consolidation"}]}
}
```

`questions.holding` counts the pending questions that hold a run (all but approvals).
Before consolidation starts, `started` is false, `documents` is empty and `verdict` null.

A paused consolidation run shows what it waits for:

```json
{"status": "paused",
 "waiting": {"step_id": "questions", "questions": [
   {"id": "Q-007", "kind": "gap", "document": "product/prd.md",
    "question": "The PRD says 3 user roles; the code has 2. Which is right?",
    "options": ["3 roles (PRD)", "2 roles (code)"], "recommended": "3 roles (PRD)",
    "free_text": true, "approver": null, "answer": null, "...": "..."}]}}
```

### Project foundation

These read-only endpoints use the same project and store as the CLI:

| Method and path | Response |
|---|---|
| `GET /repos/{repo}/foundation` | `working` and `published` lists of `{path, text}`, plus `published_commit` (the default-branch commit read, or `null` if unpublished) |
| `GET /repos/{repo}/foundation/documents` | `{working, published, published_commit}`; each document entry is `{path, size}` with `size` in UTF-8 bytes; working `.consolidation/attachments/` files are excluded |
| `GET /repos/{repo}/foundation/documents/content?state=working\|published&path=` | `{path, text, size}` for a document listed in the selected state; 404 for an unknown or unlisted path |
| `GET /repos/{repo}/foundation/runs?limit=25&offset=0` | `{runs, has_more}`: the project's root Brainstorming, Fidelity Consolidation, and Fidelity Consolidation validation runs with their recorded verdicts, newest first; not feature runs |
| `GET /repos/{repo}/foundation/runs/{run_id}` | the run brief (including `restored_from_run_id`) plus its recorded `verdict` (or `null`), saved Brainstorming `messages` including restored ancestors, and recorded Fidelity Consolidation `steps`; 404 if the run isn't a foundation run in this project |

Working documents can be newer than the published foundation. A revision pending merge
doesn't replace what the published endpoint reads from the default branch.

### Project documents

The documents Brainstorming and Fidelity Consolidation work with, read where they work: the consolidation worktree,
or the default branch while there is none. They are the files at the top of the repo and
under `docs/`, `specs/`, `.consolidation/` and `.compose/memory/` with a document extension (`.md`,
`.txt`, `.pdf`, `.docx`, `.csv`, `.json`, `.yaml`, images and a few more).

| Method and path | Body | Response |
|---|---|---|
| `GET /repos/{repo}/documents` | | `{source, version, documents: [{path, group, size, modified}]}`, sorted by path; `group` is `project`, `foundation` (`.consolidation/`, `.compose/memory/`) or `attachment`; `source` is `worktree` or `default_branch` (then `modified` is null); `version` changes whenever a document is added, removed or changed, so a client can poll it |
| `GET /repos/{repo}/documents/content?path=` | | `{path, source, size, binary, truncated, text}` as for a work item's file. 404 for a path that isn't a document |
| `POST /repos/{repo}/documents` | multipart, one `files` part per file (up to 10, 10 MB each) | 201 `{documents: [{path, size}]}`: saved in the consolidation worktree (made from the default branch when there is none) under `.consolidation/attachments/`, the name made safe and a taken one given `-2`, `-3`…; point the brainstorming at the paths (its `sources`, or the message). They are committed with the consolidation documents. Member; audited as `document_upload` with `{paths}`. 422 for another file type, 413 for a file over 10 MB |

### Example: consolidation, then a build

```bash
API=http://127.0.0.1:8765
RUN=$(curl -s -X POST $API/repos/shop/consolidation -H 'content-type: application/json' \
  -d '{"sources": ["docs/"]}' | jq -r .run_id)

curl -s $API/runs/$RUN | jq '.status, [.waiting.questions[]? | {id, question, recommended}]'

curl -s -X POST $API/repos/shop/consolidation/answers -H 'content-type: application/json' \
  -d '{"answers": {"Q-001": "confirm", "Q-002": "3 roles (PRD)"}, "by": "Rui Costa"}'
# {"recorded": ["Q-001", "Q-002"], "resumed_run": "run_…"}

# … repeat until the run completes; then:
curl -s $API/repos/shop/consolidation | jq '.verdict.result, .build'

curl -s -X POST $API/repos/shop/builds -H 'content-type: application/json' \
  -d '{"spec": "Wishlist for signed-in users"}' | jq '{run_id, warnings}'
```

## Example: a run with a review gate

```bash
API=http://127.0.0.1:8765

curl -s -X POST $API/repos -H 'content-type: application/json' \
  -d '{"path": "/work/shop"}'

RUN=$(curl -s -X POST $API/repos/shop/runs -H 'content-type: application/json' \
  -d '{"workflow": "full-cycle", "inputs": {"spec": "Wishlist for signed-in users"}}' \
  | jq -r .run_id)

curl -s $API/runs/$RUN | jq '{status, waiting}'
# {"status": "paused", "waiting": {"step_id": "review-spec", "message": "Review ...",
#  "options": ["approve", "reject"], ...}}

curl -s -X POST $API/runs/$RUN/gates/review-spec -H 'content-type: application/json' \
  -d '{"choice": "approve"}'

curl -s "$API/costs?run=$RUN&group_by=step" | jq '.groups[] | {key, cost_usd, changes}'
```

## Events

Each line of a run's event log is an event with a `type` (`run_started`, `step_started`,
`engine_event`, `hook_finished`, `gate_waiting`, `step_finished`, `run_paused`,
`run_finished`, …) and a `seq`, its position in the log.

- **Paged:** `GET /runs/{run}/events?after=<seq>&limit=500` returns
  `{run_id, events, next}`; pass `next` as `after` to continue.
- **Live:** `GET /runs/{run}/events?stream=true` is a Server-Sent Events stream. Each
  message has `id: <seq>`, `event: <type>` and the event as JSON in `data`. It ends with an
  `end` event once the run completes, pauses, fails or aborts; reconnect after a resume.
  Reconnecting with `Last-Event-ID` (or `after`) continues where you left off. A comment
  line is sent every 15 seconds when nothing happens.

```bash
curl -N "$API/runs/$RUN/events?stream=true"
```

Steps of a called workflow (`type: workflow`) are logged in that child run's own log; its
id is in `children` of `GET /runs/{run}`.
