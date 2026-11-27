# Demo server

`demo_server.py` serves the **real** compose API (`create_app`) with a scripted fake engine and
seeded data, so the app can be developed without Dex, Claude or Copilot.

```sh
uv run python app/dev/demo_server.py                 # http://127.0.0.1:8765
uv run python app/dev/demo_server.py --idle          # started items never finish (tests)
```

| flag | default | what it does |
|---|---|---|
| `--port N` | `8765` | port to listen on |
| `--host H` | `127.0.0.1` | address to bind |
| `--home DIR` | a temp dir | the `COMPOSE_HOME` to use. A temp home is deleted on exit; a `--home` is kept, and when it already holds a `config.yml` it is served as it is (no new repos, no seeding) |
| `--no-seed` | off | register the repos (with settings and members) but create no work items |
| `--idle` | off | `[demo:slow]` items wait forever, so `started` items stay started |
| `--log-level` | `warning` | uvicorn log level |

Ctrl-C stops it. Seeding runs in the background once the server is up and takes about a minute;
it prints a table of keys and states, then `Ready`.

## What it sets up

- `config.yml`: `defaults.engine: fake`, `server.cors_origins` for `http://localhost:5173`,
  `http://127.0.0.1:5173` and `http://localhost:4173` (Vite dev and preview), notifications off.
  No `auth.issuer`, so there is no sign-in: every request acts as `local`, an Admin
  (`GET /server` says `auth.enabled: false`).
- Two git repos in `<home>/demo-repos/`, registered as projects:
  - `billing-engine-v2`: a small Python billing service (money, invoices, proration, tax,
    webhooks, unittest tests) in four commits, with a constitution, so the constitution step is
    skipped. No clarity foundation, so feature runs start with the "No clarity foundation"
    warning.
  - `payments-api`: a smaller one.
- Repo settings on both: `test_command: python3 -m unittest discover -q`,
  `default_engine: claude`. Server capacity 2 (set at the end of seeding).
- Members of `billing-engine-v2` added by email (pending, as nobody signs in):
  `ana.silva@example.com` (Tech lead) and `rui.costa@example.com` (Member);
  `ana.silva@example.com` is Superuser of `payments-api`.
- The fake engine is registered as `fake`, `claude` and `copilot`.

## Seeded work items

| status | items (billing-engine-v2 unless noted) |
|---|---|
| `pending` | 2 manual (a feature and a bug), 2 `auto` (created last, when the slow runs fill both slots), 2 imported from the sample Jira backlog (`ENG-102`, `ENG-105`), 1 in payments-api |
| `started` | a feature in `implement` and a bug in `fix`, both `[demo:slow]` |
| `needs_attention` | 2 features at `clarify-gate`, a feature and a bug whose engine failed, a payments-api bug at `review-assessment` |
| `stopped` | one paused by a person (`paused by local`), one aborted with a reason |
| `completed` | 2 features (one on copilot) and a bug, plus one in payments-api |
| `buggy` | a feature and a bug that fail at `converged-check` |

Priorities are mixed P0/P1/P2. The seeder approves the gates of items not meant to stop there
(with a note, so `work_item_gate` audit rows exist).

Without `--idle`, the slow items finish after 2 to 5 minutes; their slots then free up and the
scheduler starts the two `auto` items, which stop at their review gate.

## Steering the fake engine

Put a marker in a work item's spec (the engine sees it in the specify/assess prompt and then
reads it back from the feature's `spec.md` / `assessment.md`):

| marker | behaviour |
|---|---|
| (none) | converge and complete |
| `[demo:gate]` | nothing different in the engine; the seeder just doesn't answer the gate |
| `[demo:fail]` | the engine fails in `implement` (a bug: in `fix`) → `needs_attention` |
| `[demo:unconverged]` | a feature keeps an open task in `tasks.md`; a bug's regression test keeps failing → `buggy`. **Retry** converges |
| `[demo:slow]` | `implement` / `fix` takes 2 to 5 minutes of steady output (forever with `--idle`) |

Every feature run waits at `clarify-gate` and every bug run at `review-assessment` (that is the
real workflow): answer the gate from the app, or create the item with
`inputs: {skip_clarify: true}` to skip the clarify gate. Each step streams a few messages, tool
calls (`Read`, `Grep`, `Bash`, `Write`, `Edit`) with outputs, writes files
(`specs/NNN-name/spec.md`, `plan.md`, `tasks.md`, code and tests) and reports usage
($0.02 to $0.40 per step), with 0.3 to 1.2 s pauses.

## Fixtures

`fixtures/` holds real responses from a seeded demo server (paths under the temp home are
replaced with `/home/demo/.compose`). To regenerate them:

```sh
uv run python app/dev/demo_server.py --idle   # wait for "Ready"
uv run python app/dev/capture_fixtures.py     # --url http://127.0.0.1:8765 --out app/dev/fixtures
```

`sse-sample.txt` is the first 30 lines of `GET /runs/{run}/events?stream=true` for a started
run.
