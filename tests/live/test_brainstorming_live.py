"""Live end to end: a brainstorming through the HTTP API, on Claude Code and on Copilot.

Run with: uv run pytest -m live tests/live/test_brainstorming_live.py -s
(each run is capped at RUN_CAP_USD; usually well under a dollar or two per engine)

A tiny repo with a one-paragraph idea. `POST /repos/{repo}/brainstorming` starts the
conversation with a short opening idea; then, each time the run waits for a message, the test
sends the next scripted one: an answer, "write the summary now", and the approval once the
reply asks for it. The model decides when to ask and when to write, so the test loops, up to
MAX_TURNS messages. The run must complete with a summary compose recorded as approved, with at
least one goal, committed on the consolidation branch.

The built-in brainstorming workflow is copied with the engine, model and cost caps set, so the
real one stays untouched. Copilot runs only when its engine says it can resume sessions.
"""

from __future__ import annotations

import shutil
import subprocess
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient
from typer.testing import Result

from compose.api.app import create_app
from compose.consolidation import design
from compose.core.home import Home
from compose.engines.claude import install as claude_install
from compose.engines.copilot import install as copilot_install
from compose.engines.copilot.adapter import CopilotEngine
from compose.workflows import loader

pytestmark = pytest.mark.live

CLAUDE_MODEL = "claude-sonnet-5-5"  # the skill's format rules need a capable model
RUN_CAP_USD = 5.0  # the whole brainstorming
TURN_CAP_USD = 1.5  # one engine turn
MAX_TURNS = 8  # messages sent after the opening
RUN_TIMEOUT_S = 20 * 60
ANSWERER = "compose-test"

IDEA = """\
# wc-lite

An idea, nothing built yet: a tiny command-line tool, `wc-lite FILE`, that prints the number
of words in a Markdown file, ignoring the Markdown syntax. For one writer, on their own
laptop. Python 3.11, standard library only.
"""

OPENING = (
    "I want wc-lite, described in docs/idea.md: a word count for my Markdown drafts. It's just"
    " for me. Please keep this brainstorming very short: take sensible defaults for anything I"
    " don't mention and mark them as your calls."
)
ANSWER = (
    "Success is that I stop opening an editor to count words. I have nothing else to add:"
    " go with your recommendations."
)
WRITE_NOW = (
    "Write the summary now. Settle anything still open yourself as your call, or leave it"
    " open for consolidation, and then ask me to approve it."
)
APPROVE = "I approve the design summary."


def _engine_problems(engine: str) -> list[str]:
    if engine == "claude":
        return claude_install.check()
    problems = copilot_install.check()
    if not CopilotEngine.resumes_sessions:
        problems.append("Copilot can't resume sessions here")
    return problems


@pytest.fixture(params=["claude", "copilot"])
def engine(request: pytest.FixtureRequest) -> str:
    name = str(request.param)
    problems = _engine_problems(name)
    if problems:
        pytest.skip("; ".join(problems))
    return name


@pytest.fixture
def capped_builtins(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, engine: str) -> Path:
    """The built-in workflows, with the brainstorming on ``engine`` and cost-capped."""
    target = tmp_path / "builtins"
    shutil.copytree(loader.BUILTIN_DIR, target)
    path = target / "brainstorming" / "workflow.yml"
    data = yaml.safe_load(path.read_text())
    data["workflow"]["engine"] = engine
    if engine == "claude":
        data["workflow"]["model"] = CLAUDE_MODEL  # Copilot keeps its own default model
    data["workflow"]["limits"] = {"max_cost_usd": RUN_CAP_USD}
    talk = data["steps"][0]["steps"][0]
    assert talk["id"] == "talk", talk
    talk["limits"] = {"max_cost_usd": TURN_CAP_USD}
    path.write_text(yaml.safe_dump(data, sort_keys=False))
    monkeypatch.setattr(loader, "BUILTIN_DIR", target)
    return target


def git(repo: Path, *args: str) -> str:
    return subprocess.run(
        ["git", *args], cwd=repo, check=True, capture_output=True, text=True
    ).stdout.strip()


@pytest.fixture
def project(
    cli: Callable[..., Result],
    git_repo: Path,
    monkeypatch: pytest.MonkeyPatch,
    capped_builtins: Path,
    engine: str,
) -> Path:
    """A tiny repo with `compose init` done and committed, and the idea in docs/."""
    monkeypatch.chdir(git_repo)
    init = cli("init", "--engine", engine, "--json")
    assert init.exit_code == 0, init.output
    (git_repo / "docs").mkdir()
    (git_repo / "docs" / "idea.md").write_text(IDEA)
    git(git_repo, "add", "-A")
    git(git_repo, "commit", "-q", "-m", "compose init and an idea")
    return git_repo


def wait(client: TestClient, run_id: str, turn: int) -> dict[str, Any]:
    """The run once it stops running and, if it is waiting for a message, once it has
    finished at least ``turn`` (a resumed run shows paused until its task starts)."""
    started = time.monotonic()
    while True:
        detail = client.get(f"/runs/{run_id}").json()
        if detail["status"] not in ("created", "running"):
            waiting = detail.get("waiting") or {}
            if detail["status"] != "paused" or int(waiting.get("turn") or 0) >= turn:
                return detail
        assert time.monotonic() - started < RUN_TIMEOUT_S, f"{run_id} is still running"
        time.sleep(3)


def next_message(sent: int, reply: str, summary_exists: bool) -> str:
    """The scripted answer, then "write it now", then the approval once it is asked for."""
    if summary_exists and "approv" in reply.lower():
        return APPROVE
    if sent == 0:
        return ANSWER
    return WRITE_NOW


def show(conversation: list[dict[str, Any]]) -> None:
    for said in conversation:
        who = said["from"] if said["from"] == "agent" else f"person ({said.get('by')})"
        text = " ".join(str(said.get("text") or "").split())
        print(f"  [turn {said['turn']}] {who}: {text[:400]}")


def test_brainstorming_through_api_ends_with_an_approved_summary(
    home: Home, project: Path, engine: str
) -> None:
    with TestClient(create_app(home)) as client:
        repo = client.get("/repos").json()[0]["name"]
        created = client.post(
            f"/repos/{repo}/brainstorming", json={"sources": ["docs/idea.md"], "message": OPENING}
        )
        assert created.status_code == 202, created.text
        run_id = created.json()["run_id"]
        detail = wait(client, run_id, 1)
        sent = 0
        while detail["status"] == "paused" and sent < MAX_TURNS:
            waiting = detail["waiting"]
            assert waiting["kind"] == "message", waiting
            summary_exists = (Path(detail["worktree"]) / design.DESIGN_FILE).is_file()
            text = next_message(sent, str(waiting.get("reply") or ""), summary_exists)
            posted = client.post(
                f"/repos/{repo}/brainstorming/messages", json={"message": text, "by": ANSWERER}
            )
            assert posted.status_code == 202, posted.text
            assert posted.json() == {"run_id": run_id, "turn": int(waiting["turn"]) + 1}
            sent += 1
            detail = wait(client, run_id, posted.json()["turn"])

        conversation = client.get(f"/repos/{repo}/brainstorming/messages").json()
        print(
            f"\n{engine} brainstorming {run_id}: {detail['status']}, {sent} messages,"
            f" ${detail['totals']['cost_usd']:.2f}"
        )
        show(conversation)
        assert detail["status"] == "completed", (detail["status"], detail.get("error"))

        worktree = Path(detail["worktree"])
        path = worktree / design.DESIGN_FILE
        summary = design.load(path)
        assert summary is not None, path.read_text() if path.exists() else "no summary"
        assert summary.status == "approved" and design.is_recorded(path), summary
        assert summary.approved_by == ANSWERER and summary.revision == 1, summary
        assert any(i.id.startswith("G-") and not i.withdrawn for i in summary.items), summary
        assert not (worktree / design.NEXT_FILE).exists()
        committed = git(project, "show", f"consolidation:{design.DESIGN_FILE}")
        assert committed == path.read_text().strip()  # committed on the consolidation branch

        status = client.get(f"/repos/{repo}/brainstorming").json()
        assert status["summary"]["recorded"] and status["active_run"] is None, status
        assert any(said["from"] == "person" and said["text"] == APPROVE for said in conversation)
