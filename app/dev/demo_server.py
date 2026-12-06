"""Serve the real compose API with a scripted fake engine and seeded data.

    uv run python app/dev/demo_server.py [--port 8765] [--home DIR] [--no-seed] [--idle]
                                         [--sample-data] [--real-engines] [--seed-only]

Builds a fresh COMPOSE_HOME (a temp dir unless --home names one), two demo git repos
(``billing-engine-v2`` and ``payments-api``), and serves ``create_app`` with a FakeEngine
registered as ``fake``, ``claude`` and ``copilot``. Once the server is up, a background thread
seeds work items in every status through the HTTP API. No sign-in: every request acts as
``local`` (Admin). See app/dev/README.md.

A marker in a work item's spec steers the fake engine (default: converge and complete):

    [demo:gate]         the seeder leaves it waiting at its review gate
    [demo:fail]         the engine fails during implement (or fix, for a bug)
    [demo:unconverged]  open tasks (or failing tests) remain: the run fails at converged-check
    [demo:slow]         implement/fix takes 2-5 minutes (forever with --idle)

With ``--real-engines`` only the two demo repos get the fake engine: any other repo registered
in the home (say the demo kit's todo-lite) runs the real Claude / Copilot engines.
``--seed-only`` makes the two demo repos and their items in ``--home`` (replacing earlier ones;
other repos are kept), leaves no run going and no ``auto`` item, sends no desktop
notifications, and exits: serving that home later starts nothing on its own.

The foundation phase is scripted too (brainstorming, consolidation draft/apply,
consolidation-validate), so the New Project wizard runs end to end on a repo added with POST /repos;
see the README.
"""

from __future__ import annotations

import argparse
import os
import shutil
import tempfile
import threading
from pathlib import Path

import demo.base
import uvicorn
from demo.base import BILLING, PAYMENTS
from demo.engine import registry
from demo.repos import BILLING_FILES, PAYMENTS_FILES, make_repo, write_config
from demo.seed import seed_safely
from demo.webhook_fixture import DEMO_WEBHOOK_HOST, DEMO_WEBHOOK_PORT, create_fixture_server

from compose.api.app import create_app
from compose.core.home import HOME_ENV, ensure_home

# ------------------------------------------------------------------------------- main


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--home", type=Path, help="COMPOSE_HOME to use (default: a temp dir)")
    parser.add_argument("--no-seed", action="store_true", help="serve the repos without items")
    parser.add_argument("--idle", action="store_true", help="slow (started) items never finish")
    parser.add_argument(
        "--sample-data",
        action="store_true",
        help="serve the sample backlogs and scores (compose serve --sample-data)",
    )
    parser.add_argument(
        "--real-engines",
        action="store_true",
        help="only the demo repos are scripted; other repos run the real Claude / Copilot",
    )
    parser.add_argument(
        "--seed-only",
        action="store_true",
        help="make the demo repos and items in --home (replacing earlier ones), then exit",
    )
    parser.add_argument("--log-level", default="warning")
    args = parser.parse_args()
    demo.base.IDLE = args.idle

    temp = args.home is None
    root = Path(tempfile.mkdtemp(prefix="compose-demo-")) if temp else args.home.resolve()
    fresh = not (root / "config.yml").exists()
    os.environ[HOME_ENV] = str(root)
    home = ensure_home(root)
    repos = {BILLING: root / "demo-repos" / BILLING, PAYMENTS: root / "demo-repos" / PAYMENTS}
    if fresh:
        write_config(root)
        make_repo(repos[BILLING], BILLING_FILES)
        make_repo(repos[PAYMENTS], PAYMENTS_FILES)

    if args.seed_only and temp:
        parser.error("--seed-only needs --home")
    if args.seed_only:
        os.environ["COMPOSE_NOTIFY"] = "0"  # no desktop notification for every seeded run
    refresh = args.seed_only and not fresh
    engines = registry(real_engines=args.real_engines, home=root)
    app = create_app(home, engines=engines, sample_data=args.sample_data or None)
    server = uvicorn.Server(
        uvicorn.Config(
            app, host=args.host, port=args.port, log_level=args.log_level,
            timeout_graceful_shutdown=3,
        )
    )  # fmt: skip
    failed = False

    def stop(ok: bool) -> None:  # --seed-only: done seeding
        nonlocal failed
        failed = not ok
        server.should_exit = True

    base = f"http://{args.host}:{args.port}"
    print(f"compose demo server on {base}  (COMPOSE_HOME={root})")
    print(f"Add {base} as a server in the app (npm run dev); no sign-in needed.")
    if fresh or refresh:
        what = "the repos" if args.no_seed else "the repos and work items"
        print(f"Seeding {what} in the background… (Ctrl-C stops)", flush=True)
        seed = threading.Thread(
            target=seed_safely,
            args=(base, repos, not args.no_seed),
            kwargs={
                "remake": (BILLING_FILES, PAYMENTS_FILES, root) if refresh else None,
                "settle": args.seed_only,
                "then": stop if args.seed_only else None,
            },
            daemon=True,
        )
        seed.start()
    else:
        print(f"Serving {root} as it is (already set up). Ctrl-C stops.")
    try:
        fixture_server = None
        fixture_thread = None
        if not args.seed_only:
            try:
                fixture_server = create_fixture_server()
            except OSError as exc:
                parser.error(
                    f"Cannot start demo webhook fixture at "
                    f"http://{DEMO_WEBHOOK_HOST}:{DEMO_WEBHOOK_PORT}: {exc}"
                )
            fixture_thread = threading.Thread(
                target=fixture_server.serve_forever,
                daemon=True,
            )
            fixture_thread.start()
        server.run()
    except KeyboardInterrupt:
        pass
    finally:
        if fixture_server is not None:
            if fixture_thread is not None and fixture_thread.is_alive():
                fixture_server.shutdown()
            fixture_server.server_close()
            if fixture_thread is not None:
                fixture_thread.join(timeout=3)
        if temp:
            shutil.rmtree(root, ignore_errors=True)
        print("stopped")
    if failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
