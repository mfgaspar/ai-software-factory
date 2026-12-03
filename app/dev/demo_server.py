"""Serve the real compose API with a scripted fake engine and seeded data.

    uv run python app/dev/demo_server.py [--port 8765] [--home DIR] [--no-seed] [--idle]
                                         [--sample-data]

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

The foundation phase is scripted too (brainstorm, clarity draft/apply, clarity-validate), so
the New Project wizard runs end to end on a repo added with POST /repos; see the README.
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

    app = create_app(home, engines=registry(), sample_data=args.sample_data or None)
    base = f"http://{args.host}:{args.port}"
    print(f"compose demo server on {base}  (COMPOSE_HOME={root})")
    print(f"Add {base} as a server in the app (npm run dev); no sign-in needed.")
    if fresh:
        what = "the repos" if args.no_seed else "the repos and work items"
        print(f"Seeding {what} in the background… (Ctrl-C stops)", flush=True)
        seed = threading.Thread(
            target=seed_safely, args=(base, repos, not args.no_seed), daemon=True
        )
        seed.start()
    else:
        print(f"Serving {root} as it is (already set up). Ctrl-C stops.")
    server = uvicorn.Server(
        uvicorn.Config(
            app, host=args.host, port=args.port, log_level=args.log_level,
            timeout_graceful_shutdown=3,
        )
    )  # fmt: skip
    try:
        server.run()
    except KeyboardInterrupt:
        pass
    finally:
        if temp:
            shutil.rmtree(root, ignore_errors=True)
        print("stopped")


if __name__ == "__main__":
    main()
