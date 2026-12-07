# Demo server

`demo_server.py` serves the **real** compose API (`create_app`) with a scripted fake engine and
seeded data, so the app can be developed without Dex, Claude or Copilot.

It is the command line only; the parts are in `demo/`: `base.py` (repo names, spec markers, the
step context), `engine.py` (the fake engine and which script each skill gets), `features.py`
(feature and bug skills), `foundation.py` (brainstorming, consolidation, consolidation-validate), `repos.py` (the
two demo git repos and the server config) and `seed.py` (the work items it seeds).

```sh
uv run python app/dev/demo_server.py                 # prefers 8765, prints both actual ports
uv run python app/dev/demo_server.py --idle          # started items never finish (tests)
uv run python app/dev/demo_server.py --sample-data   # sample backlogs, import and scores
```

| flag | default | what it does |
|---|---|---|
| `--port N` | `8765` | preferred API port; if 8765 is occupied, the demo selects an available port. `0` explicitly requests an available port |
| `--host H` | `127.0.0.1` | address to bind |
| `--home DIR` | a temp dir | the `COMPOSE_HOME` to use. A temp home is deleted on exit; a `--home` is kept, and when it already holds a `config.yml` it is served as it is (no new repos, no seeding) |
| `--no-seed` | off | register the repos (with settings and members) but create no work items |
| `--idle` | off | `[demo:slow]` items wait forever, so `started` items stay started |
| `--sample-data` | off | serve sample data, as `compose serve --sample-data`: the sample Jira / Azure DevOps / GitHub backlogs, import from them, and a placeholder test matrix on completed items. Without it the backlog is empty (`connected: false`), import is 409 and items have no `scores`. Current-branch Git assessments are available independently of this flag. On a kept `--home` it applies on every start (`server.sample_data` in its `config.yml` works too) |
| `--real-engines` | off | only `billing-engine-v2` and `payments-api` get the fake engine; any other repo registered in the home runs the real Claude / Copilot engines (the demo kit's `serve.sh` serves its `todo-lite` this way, from the home `setup.sh` seeded) |
| `--seed-only` | off | with `--home`: make the two demo repos and their seeded items there (replacing earlier ones; other repos are kept), then exit. Nothing is left running or `auto`: the slow items stay `pending`, so serving that home later starts no run on its own. The demo kit's `setup.sh` uses it with `--real-engines` and `--sample-data` |
| `--log-level` | `warning` | uvicorn log level |

Ctrl-C stops it. Seeding runs in the background once the server is up and takes about a minute;
it prints a table of keys and states, then `Ready`.

## What it sets up

- `config.yml`: `defaults.engine: fake`, `server.cors_origins` for `http://localhost:5173`,
  `http://127.0.0.1:5173` and `http://localhost:4173` (Vite dev and preview), notifications off.
  The local Planning API REST webhook is added in memory while the server runs.
  No `auth.issuer`, so there is no sign-in: every request acts as `local`, an Admin
  (`GET /server` says `auth.enabled: false`).
- Two git repos in `<home>/demo-repos/`, registered as projects:
  - `billing-engine-v2`: a small Python billing service (money, invoices, proration, tax,
    webhooks, unittest tests) in four commits, with a constitution, so the constitution step is
    skipped. No consolidation foundation, so feature runs start with the "No consolidation foundation"
    warning.
  - `payments-api`: a smaller one.
- Repo settings on both: `test_command: python3 -m unittest discover -q`,
  `default_engine: claude`. Server capacity 2 (set at the end of seeding).
- Members of `billing-engine-v2` added by email (pending, as nobody signs in):
  `ana.silva@example.com` (Tech lead) and `rui.costa@example.com` (Member);
  `ana.silva@example.com` is Superuser of `payments-api`.
- The fake engine is registered as `fake`, `claude` and `copilot`.

The `Planning API` webhook is a deterministic local fixture on an available port. The demo
server prints its URL and starts it alongside the Compose API; it returns `PLN-1` (feature) and
`PLN-2` (bug) for the import flow. `--seed-only` does not start the fixture; the provider is
added when the server runs. Ctrl-C closes both listeners. Existing `config.yml` files with a
stale `planning` hook are overridden in memory, not rewritten.

## Seeded work items

| status | items (billing-engine-v2 unless noted) |
|---|---|
| `pending` | 2 manual (a feature and a bug), 2 `auto` (created last, when the slow runs fill both slots), with `--sample-data` 2 imported from the sample Jira backlog (`ENG-102`, `ENG-105`), 1 in payments-api |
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
real workflow): answer the gate from the app (the work item API no longer takes
`skip_clarify`; `compose run automated -i skip_clarify=true` still does). Each step streams a few messages, tool
calls (`Read`, `Grep`, `Bash`, `Write`, `Edit`) with outputs, writes files
(`specs/NNN-name/spec.md`, `plan.md`, `tasks.md`, code and tests) and reports usage
($0.02 to $0.40 per step), with 0.3 to 1.2 s pauses.

## Demo the new project wizard

The fake engine also scripts the foundation phase, so the New Project wizard runs end to end:

- **brainstorming** (`talk`): turn 1 (`/consolidation-brainstorming`) reads the repo and asks a question;
  person turns play the answer back, ask who uses it, then offer three approaches. After the
  person has answered those (three messages counting the opening), it writes a valid
  `.consolidation/design-summary.md` (`G-1..3`, `N-1..2`, `A-1`, `C-1..2`, `D-1` from the approach
  picked, `O-1..2`) and asks for approval. A message with "approve" in it (the app sends
  `I approve the design summary.`) sets `status: approved`; compose's `check` records it
  (`approved_by`, `approved_at`, `recorded: true`) and commits on the `consolidation` branch. Any
  other message after that adds a `C-n` item. A second brainstorming session on an approved summary
  revises it in `design-summary.next.md` (the opening message becomes a new item) and the
  approval makes it revision 2.
- **consolidation** (`/consolidation <sources> draft`): writes every mandatory document from the shipped
  manifest (with its required sections) as `draft`, `decisions/ADR-001-application-shape.md`,
  a clean `coverage.yml` (every area rated, body hashes, a `design:` section for every item
  of the recorded summary) and three questions: `Q-001` a gap with options and a
  recommendation (the deployment target), `Q-002` free text (the success criteria) and
  `Q-003` an approval of `goal/problem.md` by `local`. The run pauses at `questions`;
  answering `Q-001` and `Q-002` resumes it (approvals never hold a run). `/consolidation apply`
  fills the two sections from the answers and marks every document `complete`. A later
  consolidation run with complete documents asks nothing and only refreshes the coverage record.
- **consolidation-validate**: reads only. `CONSOLIDATION: PASS` when every mandatory document is complete
  and `Q-003` was answered `approve`; otherwise `CONSOLIDATION: FAIL (<n> incomplete)`, listing
  each document's state. On PASS the consolidation workflow publishes `.compose/memory/`, commits and
  fast-forwards `main`, so `build.ok` is true straight away.

Each brainstorming turn takes 2 to 4 s, the draft about 15 s, apply about 8 s and validate 3 s.
With curl, on a fresh git repo (every request acts as `local`, so `by` is `local`):

```sh
B='http://127.0.0.1:PORT'  # replace PORT with the API port printed by demo_server.py
mkdir -p /tmp/portal && git -C /tmp/portal init -q -b main \
  && echo '# Customer portal' > /tmp/portal/README.md \
  && git -C /tmp/portal add -A && git -C /tmp/portal commit -qm init
curl -s -XPOST $B/repos -H 'content-type: application/json' \
  -d '{"path": "/tmp/portal", "name": "customer-portal"}'
R=$B/repos/customer-portal
say() { curl -s -XPOST $R/brainstorming/messages -H 'content-type: application/json' \
  -d "{\"message\": \"$1\", \"by\": \"local\"}"; }

# 1. brainstorming: an opening message, two answers, the approval (wait for each reply:
#    GET $R/brainstorming shows active_run.status paused)
curl -s -XPOST $R/brainstorming -H 'content-type: application/json' \
  -d '{"message": "A self-service portal where customers download their invoices."}'
say "Finance teams at our customers; today they email support for copies."
say "Option 1, hosted on what we already run."
say "I approve the design summary."
curl -s $R/brainstorming/messages     # the conversation
curl -s $R/brainstorming              # summary: status approved, recorded true

# 2. consolidation: drafts, then pauses on 3 questions
curl -s -XPOST $R/consolidation -H 'content-type: application/json' -d '{"mode": "mixed"}'
curl -s $R/consolidation/questions       # Q-001 gap (options), Q-002 free text, Q-003 approval
curl -s -XPOST $R/consolidation/answers -H 'content-type: application/json' -d '{"by": "local",
  "answers": {"Q-001": "AWS (ECS Fargate), run by the platform team",
              "Q-002": "80% of invoice copies served without a support ticket in 3 months",
              "Q-003": "approve"}}'    # resumed_run: the consolidation run applies and validates

# 3. validate and merge (already done by the consolidation run on PASS; both are idempotent)
curl -s -XPOST $R/consolidation/validate
curl -s $R/consolidation                 # verdict PASS, current true; build.ok true
curl -s -XPOST $R/consolidation/merge    # {"merged": true}
```

Leave `Q-003` out of the answers to see the other path: the run completes with
`FAIL (1 incomplete)` (unapproved); answer `Q-003` later, then `POST $R/consolidation/validate`
passes and merges. In the app: **New project**, give a name and the repo path, **Create
project**; in the Brainstorming panel type the opening message, **Start Brainstorming**, **Send**
the two answers, then **Approve design summary**; in the Fidelity Consolidation panel **Start Fidelity Consolidation**,
answer the three questions, **Submit answers**, and once the run ends the verdict is PASS and
**Merged** shows (**Validate** and **Merge** run the same steps again).

## Fixtures

`fixtures/` holds real responses from a seeded demo server with sample data on (paths under
the temp home are replaced with `/home/demo/.compose`). To regenerate them:

```sh
uv run python app/dev/demo_server.py --idle --sample-data   # wait for "Ready"
uv run python app/dev/capture_fixtures.py --url 'http://127.0.0.1:PORT'
```

`sse-sample.txt` is the first 30 lines of `GET /runs/{run}/events?stream=true` for a started
run.
