# Shared Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn `compose serve` into a shared server for 10–20 people: Dex sign-in, per-repo
roles, work items with six statuses and a capacity scheduler, a per-person audit trail, and
Docker Compose / Kubernetes / Helm deployment.

**Architecture:** New packages `compose.access` (identity, roles, audit) and
`compose.workitems` (work items, status, scheduler, samples) sit beside the existing runner
and store; their tables go in the same SQLite database through new migrations. The API gets
an identity dependency that replaces today's token check, and new routers per area. The
runner gains a person's pause and a per-run engine; the built-in workflows gain a final
convergence check so "Buggy" is a real failure.

**Tech Stack:** Python 3.11, FastAPI, pydantic v2, SQLite, PyJWT[crypto] (new), pytest +
FastAPI TestClient, Docker, Kubernetes, Helm 3, Dex.

**Spec:** `docs/superpowers/specs/2026-11-27-shared-server-design.md`

## Global Constraints

- With no `auth.issuer` configured, every existing route behaves exactly as today (token or no
  token), and the CLI is unchanged. All existing tests keep passing.
- Roles, lowest to highest: `member` < `tech_lead` < `superuser` (per repo); `admin` is
  server-wide from `auth.admin_groups`. Each role includes the ones below it.
- Refusals are `403` with `{"detail": "<Action> needs the <Role> role on <repo>"}`, e.g.
  `"Approving needs the Tech lead role on app"`; unauthenticated is `401`.
- Shared-token requests act as actor id `service`, name `service`, with Admin rights. With no
  auth configured, requests act as actor id `local`, name `local`, with Admin rights.
- When the caller is a signed-in person, `by` fields in request bodies are ignored and the
  person's name is used; `started_by` on runs is the person's name.
- Work item statuses, exactly: `pending`, `started`, `stopped`, `needs_attention`,
  `completed`, `buggy`.
- Work item ids: `CB-<n>`, one sequence per server, starting at 1.
- Priorities `P0`, `P1`, `P2` (default `P2`); start modes `manual` (default), `auto`; engines
  `auto`, `claude`, `copilot`; types `feature` (workflow `automated`, label `feat/`) and
  `bug` (workflow `bugfix`, label `fix/`).
- Default capacity `3`. Slots in use = work item runs in `created` or `running`.
- The convergence check step id is `converged-check` in both `automated` and `bugfix`; a run
  failed at that step is `buggy`.
- Every change made through the API writes one `audit` row; every 403 writes one with
  `result = "denied"`.
- Sample and placeholder payloads carry `"sample": true` / `"placeholder": true`.
- `docs/openapi.json` is regenerated whenever routes change (the release-docs test compares
  it); command: `uv run python -c "import json; from compose.api.app import create_app; print(json.dumps(create_app().openapi(), indent=2, sort_keys=True))" > docs/openapi.json`.
- Lint gate per task: `uv run ruff check`, `uv run ruff format --check` and `uv run mypy src`
  report nothing new beyond the known baseline (ruff: cli/build.py:57, cli/runs.py:315,
  tracking/aggregate.py:90,95; format: cli/build.py, cli/runs.py; mypy: 9 in telemetry.py).
- Tests never contact a real Dex: they sign tokens with a key generated in the test.

## Review Focus

1. **An expired, wrong-audience or wrong-issuer token** must be a 401, never a fall-through to
   local Admin. Tests: Task 2 (verifier), Task 3 `test_expired_token_is_401_not_local`.
2. **Two scheduler ticks racing** (a run ending while the 30 s tick fires) must not start more
   runs than capacity. Test: Task 8 `test_concurrent_ticks_respect_capacity`.
3. **A person who loses their role mid-session** (removed from the repo) is refused on the next
   request; roles are read per request, never cached in the token. Test: Task 3
   `test_role_removed_is_refused_next_request`.
4. **Pause requested while the run then reaches a gate** must not leave the run stuck
   `running` or lose the gate. Test: Task 4 `test_pause_then_gate_keeps_gate`.
5. **Server restart with runs in flight** leaves items in `needs_attention` with a restart
   reason, and Retry resumes them. Test: Task 7 `test_restart_then_retry_resumes`.

---

### Task 1: Access data — users, repo members, settings, audit tables

**Files:**
- Create: `src/compose/core/migrations/sqlite/0003_access.sql`
- Create: `src/compose/access/__init__.py`, `src/compose/access/models.py`,
  `src/compose/access/members.py`, `src/compose/access/audit.py`,
  `src/compose/access/settings.py`
- Test: `tests/unit/test_access_store.py`

**Interfaces:**
- Produces (models, all `Record` subclasses like `core/models.py`):
  - `Role(StrEnum)`: `MEMBER="member"`, `TECH_LEAD="tech_lead"`, `SUPERUSER="superuser"`,
    with `Role.rank` (0, 1, 2) and `Role.label` (`"Member"`, `"Tech lead"`, `"Superuser"`).
  - `User`: `id` (`"<issuer>|<sub>"`), `sub`, `issuer`, `email | None`, `name`, `created_at`,
    `last_seen | None`. Table `users`.
  - `RepoMember`: `repo_id`, `user_id | None`, `email | None` (pending, before first
    sign-in), `role: Role`, `added_by`, `added_at`. Table `repo_members`, unique
    (`repo_id`, `user_id`) and (`repo_id`, `email`).
  - `AuditEntry`: `id`, `ts`, `actor_id`, `actor_name`, `action`, `repo_id | None`,
    `work_item_id | None`, `run_id | None`, `detail: dict`, `result` (`"ok"` | `"denied"`).
    Table `audit`, indexes on `ts`, (`repo_id`, `ts`), (`actor_id`, `ts`).
  - `RepoSettings`: `repo_id` (PK), `test_command | None`, `allowed_tools: str = ""`,
    `default_engine: str = "auto"`. Table `repo_settings`.
  - Table `server_settings` (`key` PK, `value` TEXT JSON).
- Produces (functions):
  - `members.upsert_user(db, *, issuer, sub, email, name) -> User` (creates or updates
    `last_seen`; binds pending `RepoMember` rows with that email to the user).
  - `members.role_of(db, user_id, repo_id) -> Role | None`
  - `members.roles_of(db, user_id) -> dict[str, Role]` (repo_id → role)
  - `members.set_role(db, repo_id, *, user_id=None, email=None, role, added_by) -> RepoMember`
  - `members.remove(db, repo_id, user_id_or_email) -> None`; raises
    `members.LastSuperuser` when it would remove the repo's last Superuser and
    `allow_last=False` (keyword, default False).
  - `members.list_members(db, repo_id) -> list[dict]`, `members.list_users(db) -> list[User]`
  - `audit.record(db, *, actor_id, actor_name, action, repo_id=None, work_item_id=None,
    run_id=None, detail=None, result="ok") -> AuditEntry`
  - `audit.query(db, *, repo_ids: set[str] | None, actor_id=None, action=None, since=None,
    until=None, work_item_id=None, limit=100, before: str | None = None) -> list[AuditEntry]`
    (newest first; `repo_ids=None` means no repo filter; `before` is an entry id for paging)
  - `audit.to_csv(entries) -> str` (columns: ts, actor_id, actor_name, action, repo_id,
    work_item_id, run_id, result, detail as JSON)
  - `settings.get_capacity(db) -> int` (default 3), `settings.set_capacity(db, n)` (1–50),
    `settings.next_item_number(db) -> int` (atomic increment, first call returns 1),
    `settings.repo_settings(db, repo_id) -> RepoSettings`, `settings.save_repo_settings(db, s)`

- [ ] **Step 1: Write failing tests** in `tests/unit/test_access_store.py`:
  `test_upsert_user_creates_then_updates_last_seen`,
  `test_pending_member_binds_on_first_sign_in` (set_role by email, upsert_user with that
  email → `role_of(user.id, repo) == Role.TECH_LEAD`),
  `test_remove_last_superuser_refused` (raises `LastSuperuser`; succeeds with
  `allow_last=True`), `test_audit_query_filters_and_pages` (3 entries across 2 repos;
  `repo_ids={repo_a}` returns 2 newest first; `before=` the first id returns the rest),
  `test_audit_csv_header_and_row`, `test_item_numbers_increase_from_1`,
  `test_capacity_default_3_and_bounds` (`set_capacity(db, 0)` raises `ValueError`).
  Use the `db` fixture and register a repo with `registry.add_repo` on `git_repo`.
- [ ] **Step 2:** Run `uv run pytest tests/unit/test_access_store.py -q` — expect import errors.
- [ ] **Step 3:** Write the migration and the modules. Timestamps use `format_ts` text like
  the rest of the schema. `next_item_number` runs inside `db.transaction()`.
- [ ] **Step 4:** Run the new tests and `uv run pytest tests/unit/test_db.py
  tests/unit/test_models_store.py -q` — expect PASS.
- [ ] **Step 5:** Commit `Access: users, repo roles, settings and the audit table`.

---

### Task 2: OIDC token verification

**Files:**
- Modify: `pyproject.toml` (add `"PyJWT[crypto]>=2.8"` to dependencies; `uv lock`)
- Create: `src/compose/access/oidc.py`
- Test: `tests/unit/test_oidc.py`, `tests/unit/oidc_helpers.py`

**Interfaces:**
- Produces:
  - `Claims` (frozen dataclass): `issuer`, `sub`, `email | None`, `name`, `groups: tuple[str, ...]`.
    `name` falls back to `email`, then `sub`.
  - `OidcError(Exception)` — every reason a token is refused.
  - `class TokenVerifier`: `__init__(self, issuer: str, client_ids: list[str], *,
    groups_claim: str = "groups", jwks: Callable[[], dict] | None = None,
    leeway_seconds: int = 30)`; `verify(self, token: str) -> Claims`.
    Without `jwks`, keys are fetched with `httpx` from the issuer's
    `/.well-known/openid-configuration` → `jwks_uri`, cached 10 minutes, refetched once when a
    token's `kid` is unknown.
- Produces (test helper `tests/unit/oidc_helpers.py`): `FakeIssuer` with
  `issuer = "https://dex.test"`, `jwks() -> dict`, `token(sub="alice", *, email=..., name=...,
  groups=(), aud="compose-desktop", exp_in=300, issuer=None, kid=None) -> str` (RS256 with a
  key generated once per instance).

- [ ] **Step 1: Write failing tests:** `test_valid_token_gives_claims`,
  `test_expired_token_refused`, `test_wrong_audience_refused`, `test_wrong_issuer_refused`,
  `test_bad_signature_refused` (token from a second `FakeIssuer`), `test_unknown_kid_refetches_once`
  (a `jwks` callable that counts calls), `test_groups_claim_name_configurable`,
  `test_none_algorithm_refused` (an unsigned `alg: none` token). Each refusal asserts
  `OidcError`.
- [ ] **Step 2:** Run `uv run pytest tests/unit/test_oidc.py -q` — expect FAIL.
- [ ] **Step 3:** Implement with `jwt.PyJWKClient`-equivalent logic over the injected `jwks`
  dict (`jwt.PyJWK`), algorithms restricted to `RS256`/`ES256`, `audience=client_ids`,
  `issuer=issuer`, `require=["exp", "iat", "sub"]`.
- [ ] **Step 4:** Run the tests — expect PASS.
- [ ] **Step 5:** Commit `Access: verify Dex tokens`.

---

### Task 3: Request identity and role checks on every route

**Files:**
- Modify: `src/compose/core/config.py` (new `AuthConfig`; `ServerConfig.cors_origins`)
- Create: `src/compose/access/principal.py`, `src/compose/api/deps.py`
- Modify: `src/compose/api/app.py` (replace `authorize`; add checks, audit and `by` handling
  to existing routes; CORS; `create_app(..., verifier: TokenVerifier | None = None)`)
- Create: `src/compose/api/routes_access.py` (`/server`, `/me`, `/users`, members)
- Test: `tests/unit/test_api_access.py`; update `tests/unit/test_api.py`,
  `test_api_brainstorm.py`, `test_api_clarity.py` only if a shape changes (it should not)

**Interfaces:**
- Consumes: Task 1 `members.*`, `audit.record`; Task 2 `TokenVerifier`, `Claims`, `OidcError`.
- Produces:
  - `AuthConfig(_Section)`: `issuer: str | None = None`, `client_ids: list[str] = []`,
    `public_client_id: str = "compose-desktop"`, `admin_groups: list[str] = []`,
    `groups_claim: str = "groups"`. `Config.auth: AuthConfig`.
    `ServerConfig.name: str = "compose"`, `ServerConfig.cors_origins: list[str] = []`.
  - `Principal` (frozen dataclass): `id`, `name`, `email | None`, `is_admin: bool`,
    `kind: Literal["person", "service", "local", "scheduler"]`. Constant
    `SCHEDULER = Principal("scheduler", "scheduler", None, True, "scheduler")`.
  - `Action(StrEnum)` with its minimum role (a `NEEDS` map); values and needed role:
    `view` (any signed-in), `work` (member: start/pause/resume/retry/abort runs and items,
    create/edit/delete/import items, answer questions, brainstorm messages and start),
    `approve` (tech_lead: gate decisions, brainstorm approval, clarity merge/approval),
    `manage_members` (superuser; naming a superuser needs admin), `repo_settings`
    (superuser), `read_repo_audit` (superuser), `admin` (admin: repos add/remove, server
    settings, full audit). Labels for messages: `Approving`, `Changing work`,
    `Managing members`, `Changing repo settings`, `Reading the audit`, `This`.
  - `access.principal.can(db, p: Principal, action: Action, repo_id: str | None) -> bool`
  - `access.principal.require(db, p, action, repo: Repo | None) -> None` — raises
    `Forbidden(message)` and records a `denied` audit row (`action=f"denied:{action}"`).
  - `api.deps`: `get_server`, `S` (moved from `app.py`), `current_principal` (FastAPI
    dependency), `P = Annotated[Principal, Depends(current_principal)]`,
    `speaker(p: Principal, given: str | None) -> str | None` (person → `p.name`, else `given`).
  - Identity resolution in `current_principal`, in order: bearer equals `server.token` →
    service; else `auth.issuer` set → verify, `upsert_user`, admin if groups ∩
    `admin_groups`, else 401 `"sign in required"` / `"invalid token: <reason>"`;
    else (no issuer) → today's behaviour: token configured and missing/wrong → 401, otherwise
    local.
  - Routes: `GET /server` (no auth): `{"name", "version", "auth": {"enabled", "issuer",
    "client_id"}}`. `GET /me`: `{"id", "name", "email", "admin", "kind", "repos":
    {"<repo name>": "<role>"}}`. `GET /users` (superuser of any repo or admin):
    `[{"id", "name", "email", "last_seen"}]`. `GET /repos/{repo}/members` (view),
    `PUT /repos/{repo}/members` body `{"user_id"? , "email"?, "role"}` (exactly one of
    user_id/email; 422 otherwise), `DELETE /repos/{repo}/members/{user_id_or_email}`
    (`LastSuperuser` → 409 unless caller is admin).
  - Existing routes get: `add_repo`, `remove_repo` → `admin`; `decide_gate`,
    `clarity/merge` → `approve`; `clarity/answers` → `work`, plus `approve` when any answered
    question has `kind == "approval"` (the existing named-approver check still applies);
    every other POST/DELETE → `work`; GETs → `view`.
  - **Brainstorm approval** is decided by the agent after a person's turn, so it cannot be
    checked before the turn. The API stores `can_approve: bool` (from `can(p, approve)`)
    with the person's message (`RunState.messages[...]`, `queued_message`, and the
    conversation's own record). In `runner/steps/conversation.py`, an approval on a turn
    whose message has `can_approve` False is not accepted: compose sets the summary back to
    draft (`design.set_draft`), emits `{"type": "approval_refused", "by": ..., "needs":
    "tech_lead"}`, and the step waits for the next message as for any unapproved turn. A
    message with no `can_approve` key (CLI, local, older state) counts as True. Each successful change records one
    audit row with `action` = the route's name (`start_run`, `decide_gate`, `abort_run`,
    `add_repo`, …) and `run_id`/`repo_id` filled.
  - `create_run(..., started_by=speaker(p, None) or None)` for person callers.
  - Sign-in audit: `current_principal` records `action="sign_in"` when the user row is new or
    its previous `last_seen` is on an earlier UTC date (test `test_sign_in_audited_once_a_day`).

- [ ] **Step 1: Write failing tests** in `tests/unit/test_api_access.py`, with an app built
  from `create_app(home, engines=..., verifier=TokenVerifier(issuer.issuer,
  ["compose-desktop"], jwks=issuer.jwks))` and `config.yml` setting `auth.issuer` and
  `auth.admin_groups: [compose-admins]`:
  `test_no_token_is_401`, `test_expired_token_is_401_not_local`,
  `test_server_info_needs_no_auth` (`auth.enabled is True`, `client_id == "compose-desktop"`),
  `test_me_lists_roles`, `test_admin_group_gives_admin`,
  `test_member_cannot_decide_gate` (403, detail `"Approving needs the Tech lead role on app"`,
  one audit row with `result == "denied"`), `test_tech_lead_can_decide_gate`,
  `test_role_removed_is_refused_next_request`, `test_shared_token_acts_as_service`,
  `test_person_by_field_ignored` (brainstorm message with `by: "mallory"` records the
  signed-in name), `test_only_admin_names_superuser`, `test_last_superuser_kept`,
  `test_pending_email_member_binds_on_sign_in`, `test_start_run_writes_audit_row`,
  `test_member_cannot_answer_approval_question` (403), `test_member_brainstorm_approval_refused`
  (fake engine writes `status: approved` on the member's turn → summary back to draft,
  `approval_refused` event, run still waiting for a message),
  `test_tech_lead_brainstorm_approval_accepted`,
  `test_no_auth_configured_unchanged` (existing behaviour: no token configured → 200 for
  `GET /repos` with no header).
  Reuse fixtures/workflows from `tests/unit/test_api.py` (import its `DEMO`/`GATED`
  strings or move them to a shared helper module `tests/unit/api_helpers.py`).
- [ ] **Step 2:** Run `uv run pytest tests/unit/test_api_access.py -q` — expect FAIL.
- [ ] **Step 3:** Implement. Keep `app.py` routes where they are; only their signatures gain
  `p: P` and a `require(...)` line plus an `audit.record(...)` call. Map `Forbidden` → 403
  and `OidcError` → 401 in the exception handlers. Add `CORSMiddleware` only when
  `cors_origins` is non-empty.
- [ ] **Step 4:** Run `uv run pytest tests/unit -q` — the whole suite passes.
- [ ] **Step 5:** Regenerate `docs/openapi.json`; add to `docs/api.md` an "Authentication and
  roles" section replacing the current "Authentication" one (sign-in, roles table from the
  spec, 401/403, `GET /server`, `GET /me`, members routes). Commit
  `API: Dex sign-in, per-repo roles and an audit row for every change`.

---

### Task 4: Runner — a person's pause and a per-run engine

**Files:**
- Create: `src/compose/core/migrations/sqlite/0004_run_pause_engine.sql`
  (`runs.pause_requested INTEGER NOT NULL DEFAULT 0`, `runs.engine TEXT`)
- Modify: `src/compose/core/models.py` (`Run.pause_requested: bool = False`,
  `Run.engine: str | None = None`), `src/compose/runner/state.py`
  (`RunState.paused_by: str | None = None`), `src/compose/runner/runner.py`
- Test: `tests/unit/test_runner_pause.py`

**Interfaces:**
- Produces:
  - `Runner.request_pause(run_id: str, by: str) -> Run`: running → sets `pause_requested`,
    appends event `{"type": "pause_requested", "by": by}`; created → paused at once with
    `paused_by`; paused/completed/failed/aborted → `RunError("Run <id> is <status>; only a
    running run can be paused")`.
  - Between top-level steps (`RunContext.run_step` before starting a step that is not
    already completed), if `pause_requested` is set in the DB: the run goes `paused`,
    `state.paused_at = <that step id>`, `state.paused_by = <by>`, `pause_requested` cleared,
    event `{"type": "run_paused", "by": by, "at": step_id}`. Resume (existing
    `prepare_resume`/`execute`) clears `paused_by` and continues from that step.
  - A pause requested while the run then pauses at a gate leaves it paused at the gate with
    `paused_by` unset and `pause_requested` cleared (the person's pause is satisfied).
  - `Runner.create_run(..., engine: str | None = None)` stores `Run.engine`; engine
    resolution becomes `step.engine or meta.engine or run.engine or defaults.engine` at the
    three places in `runner.py` (lines ~226, ~254, ~815/889). `"auto"` is stored as `None`.
  - `views.run_brief`/`run_detail` include `"paused_by"` and `"engine"`.

- [ ] **Step 1: Write failing tests** (fake engine, like `test_runner_flow.py`):
  `test_pause_stops_before_next_step` (3 shell steps, step 1 sleeps; pause during it →
  status paused, `paused_at == "two"`, step one completed, step two never started),
  `test_resume_after_pause_finishes`, `test_pause_then_gate_keeps_gate`,
  `test_pause_finished_run_refused`, `test_pause_created_run_pauses_at_once`,
  `test_run_engine_overrides_default` (config default `fake`, a second fake engine
  `fake2`, `create_run(..., engine="fake2")` → step exec `engine == "fake2"`).
- [ ] **Step 2:** Run `uv run pytest tests/unit/test_runner_pause.py -q` — expect FAIL.
- [ ] **Step 3:** Implement. Check the flag with one `SELECT pause_requested` per step (no
  extra watcher task).
- [ ] **Step 4:** Run `uv run pytest tests/unit -q` — PASS.
- [ ] **Step 5:** Commit `Runner: a person can pause a run between steps; a run can name its engine`.

---

### Task 5: Workflows — convergence check and retry workflows

**Files:**
- Modify: `src/compose/workflows/builtins/automated/workflow.yml` (version bump minor),
  `src/compose/workflows/builtins/bugfix/workflow.yml` (version bump minor)
- Create: `src/compose/workflows/builtins/automated-retry/workflow.yml`,
  `src/compose/workflows/builtins/bugfix-retry/workflow.yml`
- Test: `tests/unit/test_builtin_workflows.py` (extend), `tests/unit/test_convergence.py`

**Interfaces:**
- Produces:
  - `automated`: after `converge-loop`, step `converged-check` (`type: shell`, no
    `continue_on_error`) that exits non-zero with stderr `unconverged: open tasks remain in
    tasks.md` when `tasks.md` still has an open `- [ ]` task.
  - `bugfix`: after `fix-loop` and before `verify`, step `converged-check` that exits
    non-zero with stderr `unconverged: tests still fail` when `steps.test.output.exit_code != 0`.
  - `automated-retry` (feature scope; inputs `reasoning`, `code`, `allowed_tools` as in
    `automated`): the `converge-loop` (fresh 3 iterations) then `converged-check`.
  - `bugfix-retry` (feature scope; inputs `test_command` required, `allowed_tools`):
    `fix-loop` then `converged-check` then `verify`.
  - This task only guarantees the step id and the failure; Task 6 maps it to `buggy`.

- [ ] **Step 1: Write failing tests:** `test_automated_fails_unconverged_when_tasks_open`
  (fake engine that never ticks tasks → run failed, failed exec `step_id ==
  "converged-check"`), `test_automated_completes_when_tasks_done`,
  `test_bugfix_fails_unconverged_when_tests_fail` (`test_command: "false"`),
  `test_bugfix_completes_when_tests_pass` (`test_command: "true"`),
  `test_retry_workflows_validate` (both load with `loader.resolve`),
  `test_automated_retry_runs_only_converge` (on an existing feature: no `specify` exec).
  Follow the fixtures already used for these workflows in `test_builtin_workflows.py`.
- [ ] **Step 2:** Run them — expect FAIL.
- [ ] **Step 3:** Edit the YAML. Update the workflow descriptions to say the run fails when
  the loop ends without converging.
- [ ] **Step 4:** Run `uv run pytest tests/unit -q` — PASS (adjust any existing test that
  asserted the old "completes anyway" behaviour, and say so in the report).
- [ ] **Step 5:** Update `docs/workflow-reference.md` where it describes these loops. Commit
  `Workflows: a run that doesn't converge fails at converged-check; retry workflows`.

---

### Task 6: Work items — table, service and status

**Files:**
- Create: `src/compose/core/migrations/sqlite/0005_work_items.sql`
- Create: `src/compose/workitems/__init__.py`, `models.py`, `status.py`, `service.py`
- Test: `tests/unit/test_work_items.py`

**Interfaces:**
- Consumes: Task 1 `settings.next_item_number`, `settings.repo_settings`; Task 4
  `Runner.request_pause`, `create_run(engine=)`; Task 5 step `converged-check`, retry
  workflow ids.
- Produces:
  - `WorkItem` record (table `work_items`): `id`, `number`, `repo_id`, `type`
    (`feature`|`bug`), `title`, `spec`, `priority`, `start_mode`, `engine`,
    `inputs: dict` (only `with_constitution`, `with_checklist`, `skip_clarify` booleans),
    `source` (`manual`|`jira`|`azure_devops`|`github`), `source_key | None`, `created_by`,
    `created_at`, `updated_at`, `feature_id | None`, `run_ids: list[str]`,
    `start_error | None`, `abort_reason | None`, `aborted_by | None`.
  - `status.derive(db, home, item) -> Status` where `Status` is a dataclass:
    `status` (one of the six), `reason: str | None`, `waiting_for: dict | None`
    (`{"kind": "gate"|"question"|"message", "step_id", "role": "tech_lead"|"member"}`),
    `run: Run | None`. Rules exactly as the spec's status table; `start_error` set and no run
    → `needs_attention` with that reason; run failed with error containing
    `"interrupted"` or marked by `recover_stale_runs` → `needs_attention`, reason
    `"interrupted by a server restart"`; failed at `converged-check` → `buggy`; paused with
    `paused_by` → `stopped`; aborted → `stopped` with reason `abort_reason`.
  - `service.create(db, repo, *, by: str, type, title, spec, priority="P2",
    start_mode="manual", engine="auto", inputs=None, source="manual", source_key=None)
    -> WorkItem` (validates: title and spec non-blank, booleans only for the three inputs).
  - `service.edit(db, item, **fields) -> WorkItem` and `service.delete(db, item)` — only while
    `pending` with no run (`WorkItemError` otherwise).
  - `async service.start(server, item, *, by: str) -> WorkItem`: picks workflow
    (`automated`/`bugfix`), builds inputs with `clarity.build_inputs` (for bugs adds
    `test_command` from repo settings — missing → `WorkItemError("Set the repo's test
    command before starting a bug")`), `allowed_tools` from repo settings, engine (item's,
    else repo default, `auto` → None), `create_run(..., started_by=by, engine=...)`, then
    `server.launch`. Records `feature_id` and appends the run id. Refusals raise as today
    (`PreflightError`, `RunError`) and leave the item unchanged.
  - `service.pause(server, item, by)`, `async service.resume(server, item, by)`,
    `async service.retry(server, item, by)` (buggy → new run of the retry workflow on the
    item's feature; needs_attention after failure → resume the failed run; anything else →
    `WorkItemError`), `service.abort(server, item, by, reason)` (reason required).
  - `service.view(db, home, item) -> dict`: item fields, `"key": "CB-<n>"`,
    `"label": "feat/"|"fix/"`, `status`, `reason`, `waiting_for`, `branch`, current step and
    `"progress": {"step": n, "of": N}` (top-level steps of the workflow), `cost_usd`,
    `diff: {"files", "added", "removed"}` (from `views.cost`/run detail totals).
  - `WorkItemError` → 409 in the API (Task 7).

- [ ] **Step 1: Write failing tests:** `test_create_assigns_cb_ids`, `test_create_rejects_blank_spec`,
  `test_status_pending_before_start`, `test_status_started_while_running`,
  `test_status_needs_attention_at_gate` (`waiting_for.role == "tech_lead"`),
  `test_status_needs_attention_at_question` (`role == "member"`),
  `test_status_stopped_after_pause`, `test_status_stopped_after_abort_with_reason`,
  `test_status_completed`, `test_status_buggy_after_unconverged`,
  `test_status_needs_attention_after_restart` (run marked failed by `recover_stale_runs`),
  `test_retry_buggy_starts_retry_workflow`, `test_retry_restart_resumes_same_run`,
  `test_bug_without_test_command_refused`, `test_edit_only_while_pending`,
  `test_progress_counts_top_level_steps`. Use small custom workflows in a temp repo where
  the built-ins are too slow, but `test_status_buggy_after_unconverged` uses a workflow with a
  failing step id `converged-check`. Use `tests/unit/clarity_helpers.py` to pass the
  clarity foundation preflight where a feature run needs it.
- [ ] **Step 2:** Run `uv run pytest tests/unit/test_work_items.py -q` — expect FAIL.
- [ ] **Step 3:** Implement. `service.start` etc. take the `Server` from `api/app.py` only
  through a small protocol (`db`, `home`, `runner()`, `launch()`), so tests can use the real
  `Server`.
- [ ] **Step 4:** Run the suite — PASS.
- [ ] **Step 5:** Commit `Work items: records, actions and the six statuses`.

---

### Task 7: Work item API

**Files:**
- Create: `src/compose/api/routes_work_items.py`
- Modify: `src/compose/api/app.py` (include router; `WorkItemError` → 409)
- Test: `tests/unit/test_api_work_items.py`

**Interfaces:**
- Consumes: Task 3 `P`, `S`, `require`, `audit.record`, `speaker`; Task 6 `service.*`,
  `status.derive`.
- Produces routes (all under `/repos/{repo}/work-items`; ids in paths are `CB-<n>`):
  - `GET ""` — `status`, `type` filters, `q` (matches key or title, case-insensitive),
    newest first; each entry is `service.view`.
  - `POST ""` (work) body `{type, title, spec, priority?, start_mode?, engine?, inputs?,
    start?: bool}`; `start: true` creates then starts (if the start is refused the item
    stays, response 201 with `"start_error"`); 201.
  - `GET "/{item}"` — view plus `"audit"`: that item's audit entries, newest first.
  - `PATCH "/{item}"`, `DELETE "/{item}"` (work).
  - `POST "/{item}/start" | "/pause" | "/resume" | "/retry"` (work), `POST "/{item}/abort"`
    (work) body `{"reason"}` (blank → 422).
  - Gate decision for an item: `POST "/{item}/gate"` body `{"choice", "note"?}` (approve);
    delegates to the existing gate path for the item's latest run; `note` is stored in the
    audit detail.
  - Every change writes an audit row with `work_item_id`, actions
    `work_item_create|edit|delete|start|pause|resume|retry|abort|gate`.
- `service.pause`/`start` etc. write `by = speaker(p, None) or p.name`.

- [ ] **Step 1: Write failing tests:** `test_create_and_list`, `test_create_and_start`,
  `test_search_by_key_and_title`, `test_filter_by_status`, `test_member_can_start`,
  `test_viewer_without_role_cannot_start` (403), `test_pause_resume_flow`,
  `test_abort_needs_reason`, `test_item_gate_needs_tech_lead`, `test_item_detail_has_audit`,
  `test_restart_then_retry_resumes` (Review Focus 5: create app, start a slow run, exit the
  TestClient context (shutdown marks it failed), new client → item `needs_attention` with
  reason `"interrupted by a server restart"`, retry → started).
- [ ] **Step 2:** Run — expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the suite — PASS.
- [ ] **Step 5:** Regenerate `docs/openapi.json`; add a "Work items" section to `docs/api.md`
  (fields, statuses table, actions, examples). Commit `API: work items`.

---

### Task 8: Scheduler and server settings

**Files:**
- Create: `src/compose/workitems/scheduler.py`
- Modify: `src/compose/api/app.py` (start/stop the scheduler in `lifespan`; wake it from
  item create/edit, run end, settings change), `src/compose/api/routes_access.py`
  (settings routes)
- Test: `tests/unit/test_scheduler.py`

**Interfaces:**
- Consumes: Task 1 `settings.get_capacity`; Task 6 `service.start`, `status.derive`.
- Produces:
  - `class Scheduler`: `__init__(self, server, *, interval_seconds: float = 30.0)`,
    `start()`, `async stop()`, `wake()`, `async tick() -> list[str]` (item ids started).
    `tick` holds an `asyncio.Lock` so two ticks never interleave; it counts slots as work
    item runs in `created`/`running`, then starts `auto` items in `pending` with no
    `start_error`, ordered `priority` then `created_at`, until capacity. A refused start
    sets `start_error` (item → needs_attention) and continues with the next item. Actor for
    audit: `SCHEDULER`, action `work_item_start`, detail `{"auto": true}`.
  - The server calls `scheduler.wake()` from `Server._execute`'s end (any outcome), and the
    routes that create items, set `start_mode`, start/retry by hand or change capacity.
  - Starting or editing an item by hand clears `start_error`.
  - `GET /server/settings` (view): `{"capacity", "slots_in_use"}`;
    `PUT /server/settings` (admin) body `{"capacity"}` (1–50).
  - `GET /repos/{repo}/settings` (view), `PUT /repos/{repo}/settings` (repo_settings) body
    `{test_command?, allowed_tools?, default_engine?}`.

- [ ] **Step 1: Write failing tests:** `test_tick_starts_auto_items_up_to_capacity`
  (capacity 2, 3 auto items → 2 started), `test_manual_items_not_started`,
  `test_priority_then_age_order`, `test_paused_runs_free_a_slot`,
  `test_concurrent_ticks_respect_capacity` (Review Focus 2: `asyncio.gather(tick(), tick())`
  → total started ≤ capacity), `test_refused_start_marks_needs_attention_and_skips`
  (a bug item with no repo test command), `test_settings_routes_need_admin`,
  `test_repo_settings_need_superuser`.
- [ ] **Step 2:** Run — expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the suite — PASS.
- [ ] **Step 5:** Regenerate `docs/openapi.json`; document capacity and settings in
  `docs/api.md`. Commit `Server: a scheduler that starts auto work items as capacity frees up`.

---

### Task 9: Dashboard, sample backlog and placeholder scores

**Files:**
- Create: `src/compose/workitems/dashboard.py`, `src/compose/workitems/samples.py`
- Create: `src/compose/api/routes_dashboard.py`
- Modify: `src/compose/workitems/service.py` (`view` adds `scores` for completed items)
- Test: `tests/unit/test_dashboard.py`

**Interfaces:**
- Produces:
  - `dashboard.summary(db, home, repos: list[Repo], *, since, until, principal) -> dict`:
    `{"counts": {"<status>": {"total", "features", "bugs"}} (all six, zero-filled),
    "spend_usd": float (runs of those repos started in the window, from views.cost),
    "attention": [<item view>]}` where `attention` lists needs_attention items whose
    `waiting_for.role` the principal holds on that repo (or is admin).
  - Routes: `GET /repos/{repo}/dashboard?since=&until=` and `GET /dashboard?since=&until=`
    (all repos). Default window: last 7 days.
  - `samples.backlog(provider: Literal["jira","azure_devops","github"], repo_name) -> dict`:
    `{"provider", "connected": True, "board": "<REPO>-ENG", "sample": True, "items":
    [{"source_key", "title", "type", "workflow", "engine", "spec"}]}` — 4–6 fixed items per
    provider. `GET /repos/{repo}/backlog?provider=` (view).
  - `POST /repos/{repo}/work-items/import` (work) body `{"provider", "source_keys": [...],
    "start_mode"?}` → creates items with `source`/`source_key` from the samples; unknown keys
    → 422; returns the created views. Audit action `work_item_import`.
  - `samples.scores(item_id: str) -> dict` seeded by `random.Random(item_id)`:
    `{"placeholder": True, "merge_danger": {"score": 0–100, "tier": "low"|"medium"|"high"},
    "blast_radius": {"services": 1–8, "tier"}, "tests": {"unit": {"passed", "total"},
    "integration": ..., "e2e": ..., "security_lint": {"passed": bool}}}` (passed == total for
    completed items). `service.view` includes `"scores"` only when status is `completed`.

- [ ] **Step 1: Write failing tests:** `test_counts_zero_filled_and_split`,
  `test_spend_in_window`, `test_attention_only_for_my_role`, `test_all_repos_dashboard`,
  `test_backlog_sample_flagged`, `test_import_creates_items_with_source`,
  `test_import_unknown_key_422`, `test_scores_stable_and_only_when_completed`.
- [ ] **Step 2:** Run — expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the suite — PASS.
- [ ] **Step 5:** Regenerate `docs/openapi.json`; document dashboard, backlog samples and
  placeholders in `docs/api.md`. Commit `API: dashboard counts, a sample backlog and placeholder scores`.

---

### Task 10: Audit API

**Files:**
- Create: `src/compose/api/routes_audit.py`
- Test: `tests/unit/test_api_audit.py`

**Interfaces:**
- Consumes: Task 1 `audit.query`, `audit.to_csv`; Task 3 roles.
- Produces: `GET /audit?repo=&user=&action=&work_item=&since=&until=&limit=&before=&format=json|csv`.
  Visibility: admin → everything; otherwise entries for repos where the caller is
  superuser plus the caller's own entries (any repo). `repo=` for a repo the caller can't
  read → 403. JSON: `{"entries": [...], "next": "<id>" | null}`; CSV with
  `Content-Disposition: attachment; filename="compose-audit.csv"`.

- [ ] **Step 1: Write failing tests:** `test_admin_sees_all`, `test_superuser_sees_repo`,
  `test_member_sees_only_own`, `test_member_repo_filter_403`, `test_paging_next`,
  `test_csv_export`, `test_denied_attempts_listed`.
- [ ] **Step 2:** Run — expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the suite — PASS.
- [ ] **Step 5:** Regenerate `docs/openapi.json`; document `GET /audit` and the list of
  audited actions in `docs/api.md`. Commit `API: read and export the audit trail`.

---

### Task 11: Container image and Docker Compose

**Files:**
- Create: `Dockerfile`, `.dockerignore`
- Create: `deploy/docker-compose/docker-compose.yml`, `deploy/docker-compose/dex.yml`,
  `deploy/docker-compose/compose-config.yml`, `deploy/docker-compose/.env.example`,
  `deploy/docker-compose/README.md`
- Test: `tests/unit/test_deploy_files.py`

**Interfaces:**
- Produces:
  - Image: Python 3.12 slim, `git`, Node 20 (for `npx skills` and the Copilot CLI), the
    Claude Code CLI (`@anthropic-ai/claude-code`) and GitHub Copilot CLI via npm, compose
    installed from the source with `uv`; non-root user `compose` (uid 10001);
    `COMPOSE_HOME=/data`; `VOLUME /data`; `EXPOSE 8765`;
    `CMD ["compose", "serve", "--host", "0.0.0.0", "--port", "8765"]`;
    `HEALTHCHECK` on `/health`.
  - `docker-compose.yml`: services `compose` (build `../..`, volume `compose-data:/data`,
    config mounted at `/data/config.yml`, env from `.env`: `ANTHROPIC_API_KEY`,
    `GH_TOKEN`, `COMPOSE_API_TOKEN`, git identity) and `dex`
    (`ghcr.io/dexidp/dex:v2.41.1`, `dex.yml` mounted, port 5556). Network so compose reaches
    Dex at `http://dex:5556/dex` and browsers at `http://localhost:5556/dex`.
  - `dex.yml`: issuer `http://localhost:5556/dex`, sqlite storage, static clients
    `compose-desktop` (public, redirect `http://127.0.0.1:*` loopback per RFC 8252 — use
    Dex's `public: true`) and `compose-web` (redirect `http://localhost:5173/callback`),
    `enablePasswordDB: true` with one static user `admin@example.com` (bcrypt hash of a
    placeholder password documented in the README as "change this"), and commented
    connector examples for LDAP, GitHub and generic OIDC. A static `groups` value cannot be
    set on password users, so the README explains making the first Admin with the shared
    token (`PUT /repos/{repo}/members`) or a real connector with groups.
  - `compose-config.yml`: `auth` (issuer, client ids, `admin_groups: [compose-admins]`),
    `server.cors_origins`.
  - README: start, sign in, add a repo, create the first work item, back up `/data`.

- [ ] **Step 1: Write failing tests** in `tests/unit/test_deploy_files.py`:
  `test_compose_file_parses_and_names_services` (yaml load; services `compose`, `dex`),
  `test_dex_config_has_both_clients`, `test_compose_config_loads` (`Config.model_validate`
  on `compose-config.yml` succeeds), `test_dockerfile_runs_as_non_root`
  (`USER compose` present), `test_env_example_has_no_real_secrets`
  (values are empty or `change-me`).
- [ ] **Step 2:** Run — expect FAIL.
- [ ] **Step 3:** Write the files. If `docker` is available, run
  `docker compose -f deploy/docker-compose/docker-compose.yml config -q` and
  `docker build -t compose-server:dev .`; report whether they ran.
- [ ] **Step 4:** Run the tests — PASS.
- [ ] **Step 5:** Commit `Deploy: a server image and Docker Compose with Dex`.

---

### Task 12: Kubernetes manifests and Helm chart

**Files:**
- Create: `deploy/kubernetes/` — `namespace.yaml`, `compose-configmap.yaml`,
  `compose-secret.example.yaml`, `compose-pvc.yaml`, `compose-deployment.yaml`,
  `compose-service.yaml`, `ingress.yaml`, `dex-configmap.yaml`, `dex-deployment.yaml`,
  `dex-service.yaml`, `kustomization.yaml`, `README.md`
- Create: `deploy/helm/compose/` — `Chart.yaml` (dependency `dex` from
  `https://charts.dexidp.io`, `condition: dex.enabled`), `values.yaml`,
  `templates/_helpers.tpl`, `configmap.yaml`, `secret.yaml`, `pvc.yaml`, `deployment.yaml`,
  `service.yaml`, `ingress.yaml`, `NOTES.txt`, `README.md`
- Create: `docs/deploy.md`
- Test: `tests/unit/test_deploy_files.py` (extend)

**Interfaces:**
- Produces:
  - Deployment: `replicas: 1`, `strategy: {type: Recreate}`, PVC mounted at `/data`,
    config from the ConfigMap at `/data/config.yml` via `subPath`, secrets as env,
    liveness and readiness `httpGet /health`, `securityContext.runAsNonRoot: true`,
    `fsGroup: 10001`, resource requests/limits.
  - Helm values: `image.{repository,tag,pullPolicy}`, `server.name`,
    `auth.{issuer,clientIds,publicClientId,adminGroups}`, `corsOrigins`,
    `persistence.{size,storageClass}`, `ingress.{enabled,className,host,tls}`,
    `secrets.{existingSecret,anthropicApiKey,ghToken,apiToken}`, `resources`,
    `dex.enabled` (default false) with a commented example `dex.config`.
  - `docs/deploy.md`: Docker Compose, Kubernetes, Helm, several servers sharing one Dex
    (one release per server; add each server's web origin to the Dex client), the
    secrets each needs, backing up `/data`, and that one server is one replica. Capacity is
    set through `PUT /server/settings`, not the chart.

- [ ] **Step 1: Write failing tests:** `test_k8s_manifests_parse` (every YAML in
  `deploy/kubernetes` loads; Deployment has `replicas: 1` and `Recreate`),
  `test_helm_chart_metadata` (`Chart.yaml` apiVersion v2, the dex dependency with its
  condition), `test_helm_values_have_expected_keys`. If `helm` is on PATH, also
  `test_helm_lint` running `helm lint deploy/helm/compose` and `helm template` (skip
  otherwise, with `pytest.mark.skipif`).
- [ ] **Step 2:** Run — expect FAIL.
- [ ] **Step 3:** Write the files.
- [ ] **Step 4:** Run the tests — PASS. Run `helm lint` / `kubectl apply --dry-run=client -k
  deploy/kubernetes` if available; report whether they ran.
- [ ] **Step 5:** Link `docs/deploy.md` from `README.md`. Commit
  `Deploy: Kubernetes manifests, a Helm chart and the deployment guide`.
