from __future__ import annotations

import os
import re
import select
import signal
import socket
import subprocess
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

import httpx
import pytest
import yaml

from app.dev.demo.repos import write_config
from app.dev.demo.webhook_fixture import create_fixture_server


@contextmanager
def running_fixture(port: int = 0) -> Iterator[ThreadingHTTPServer]:
    server = create_fixture_server(port=port)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def test_demo_webhook_fixture_serves_static_issues() -> None:
    with running_fixture() as server:
        response = httpx.get(f"http://127.0.0.1:{server.server_port}/api/issues")

    assert response.status_code == 200
    assert response.json() == {
        "issues": [
            {
                "key": "PLN-1",
                "summary": "Add CSV export",
                "kind": "feature",
                "description": "Allow finance to export invoices as CSV.",
            },
            {
                "key": "PLN-2",
                "summary": "Fix duplicate invoice",
                "kind": "bug",
                "description": "Avoid creating a second invoice for a retried payment.",
            },
        ]
    }


def test_demo_webhook_fixture_rejects_unknown_paths_and_methods() -> None:
    with running_fixture() as server:
        url = f"http://127.0.0.1:{server.server_port}"
        unknown_path = httpx.get(f"{url}/unknown")
        unsupported_method = httpx.post(f"{url}/api/issues")

    assert unknown_path.status_code == 404
    assert unsupported_method.status_code == 405


def test_demo_webhook_fixture_rejects_an_occupied_port() -> None:
    server = create_fixture_server(port=0)
    try:
        with pytest.raises(OSError):
            create_fixture_server(port=server.server_port)
    finally:
        server.server_close()


def test_write_config_does_not_persist_a_webhook_port(tmp_path: Path) -> None:
    write_config(tmp_path)
    config = yaml.safe_load((tmp_path / "config.yml").read_text())

    assert "backlog_hooks" not in config["server"]
    assert "port" not in config["server"]


def test_demo_server_assigns_ports_overrides_stale_hook_and_stops_both(
    tmp_path: Path,
) -> None:
    config_path = tmp_path / "config.yml"
    config_path.write_text(
        yaml.safe_dump(
            {
                "server": {
                    "backlog_hooks": [
                        {
                            "id": "planning",
                            "name": "Planning API",
                            "url": "http://127.0.0.1:1/api/issues",
                            "items_path": "issues",
                            "fields": {
                                "source_key": "key",
                                "title": "summary",
                                "type": "kind",
                                "spec": "description",
                            },
                        }
                    ]
                }
            }
        )
    )
    original_config = config_path.read_text()
    repo = tmp_path / "repo"
    repo.mkdir()
    subprocess.run(["git", "init", "-q", "-b", "main"], cwd=repo, check=True)
    (repo / "README.md").write_text("# Test repo\n")
    subprocess.run(["git", "add", "."], cwd=repo, check=True)
    subprocess.run(
        [
            "git",
            "-c",
            "user.name=Demo",
            "-c",
            "user.email=demo@example.test",
            "commit",
            "-qm",
            "Initial",
        ],
        cwd=repo,
        check=True,
    )
    root = Path(__file__).resolve().parents[2]
    preferred_port = socket.socket()
    try:
        preferred_port.bind(("127.0.0.1", 8765))
        preferred_port.listen()
    except OSError:
        preferred_port.close()
        preferred_port = None
    process = subprocess.Popen(
        [sys.executable, "-u", "app/dev/demo_server.py", "--home", str(tmp_path)],
        cwd=root,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    api_port = fixture_port = None
    output = b""
    try:
        assert process.stdout is not None
        deadline = time.monotonic() + 15
        while (api_port is None or fixture_port is None) and time.monotonic() < deadline:
            ready, _, _ = select.select([process.stdout], [], [], 1)
            if not ready:
                continue
            chunk = os.read(process.stdout.fileno(), 4096)
            if not chunk:
                break
            output += chunk
            if match := re.search(rb"compose demo server on http://127\.0\.0\.1:(\d+)", output):
                api_port = int(match.group(1))
            if match := re.search(rb"Planning API fixture on http://127\.0\.0\.1:(\d+)", output):
                fixture_port = int(match.group(1))
        assert api_port and fixture_port and api_port != fixture_port, output[-500:]
        assert api_port != 8765
        assert b"Port 8765 is already in use" in output
        with httpx.Client(timeout=2) as client:
            for _ in range(50):
                try:
                    if client.get(f"http://127.0.0.1:{api_port}/health").status_code == 200:
                        break
                except httpx.ConnectError:
                    time.sleep(0.1)
            else:
                pytest.fail("Demo API never became ready")
            assert (
                client.get(f"http://127.0.0.1:{fixture_port}/api/issues").json()["issues"][0]["key"]
                == "PLN-1"
            )
            added = client.post(
                f"http://127.0.0.1:{api_port}/repos",
                json={"path": str(repo), "name": "fixture-test"},
            )
            assert added.status_code == 201, added.text
            backlog = client.get(
                f"http://127.0.0.1:{api_port}/repos/fixture-test/backlog",
                params={"provider": "planning"},
            )
            assert backlog.status_code == 200, backlog.text
            assert [item["source_key"] for item in backlog.json()["items"]] == [
                "PLN-1",
                "PLN-2",
            ]
        assert config_path.read_text() == original_config
    finally:
        if process.poll() is None:
            process.send_signal(signal.SIGINT)
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)
            raise
        finally:
            if process.stdout is not None:
                process.stdout.close()
            if preferred_port is not None:
                preferred_port.close()
    assert process.returncode == 0
    for port in (api_port, fixture_port):
        assert port is not None
        with pytest.raises(OSError):
            socket.create_connection(("127.0.0.1", port), timeout=1)


def test_seed_only_does_not_bind_the_normal_api_port(tmp_path: Path) -> None:
    root = Path(__file__).resolve().parents[2]
    result = subprocess.run(
        [
            sys.executable, "-u", "app/dev/demo_server.py",
            "--home", str(tmp_path), "--seed-only", "--no-seed",
        ],
        cwd=root,
        capture_output=True,
        text=True,
        timeout=20,
        check=True,
    )

    match = re.search(r"compose demo server on http://127\.0\.0\.1:(\d+)", result.stdout)
    assert match, result.stdout
    assert int(match.group(1)) != 8765
    assert "Repos registered, no work items" in result.stdout
    assert "CancelledError" not in result.stderr
