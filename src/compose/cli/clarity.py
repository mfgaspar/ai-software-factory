"""``compose clarity``: the clarity foundation, as tracked runs on the clarity branch.

``compose clarity [SOURCES…]`` starts a run; a first word that isn't a subcommand
(``status``, ``questions``, ``answer``, ``check``, ``validate``, ``merge``) is taken as a
source, so a source named like a subcommand needs ``./`` (``compose clarity ./status``).
"""

from __future__ import annotations

import subprocess
import sys
from enum import StrEnum
from pathlib import Path
from typing import Any

import typer
from rich.table import Table

from compose.clarity import branch as clarity_branch
from compose.clarity import coverage, service
from compose.clarity.fingerprint import CLARITY_DIR
from compose.cli.common import (
    _SourcesGroup,
    console,
    err_console,
    handle_errors,
    open_store,
    print_json,
)
from compose.cli.runs import (
    JSON_HELP,
    Progress,
    _finish,
    _is_interactive,
    _make_runner,
    follow,
    run_foreground,
    spawn,
    styled,
)
from compose.core import store
from compose.core.config import load_config
from compose.core.db import Database
from compose.core.home import Home
from compose.core.models import Repo, RunStatus, StepExec
from compose.engines.base import EngineTask
from compose.engines.claude import install as installer
from compose.engines.copilot import install as copilot_installer
from compose.engines.copilot.adapter import by_name
from compose.repos import registry
from compose.runner.errors import RunError
from compose.runner.recovery import recover_stale_runs
from compose.runner.steps.questions import answerer

REPO_HELP = "Repo name or id (default: here)."
DETACH_HELP = "Run in the background."


class Mode(StrEnum):
    MIXED = "mixed"
    AUTO = "auto"
    INTERACTIVE = "interactive"


app = typer.Typer(
    cls=_SourcesGroup,
    help="The clarity foundation: start a run, answer its questions, validate and merge."
    " compose clarity [SOURCES...] [--mode mixed|auto|interactive] starts a run (options:"
    " compose clarity start --help); a source named like a subcommand needs ./.",
)


def _has_tty() -> bool:
    return sys.stdin.isatty() and sys.stdout.isatty()


def _attached(argv: list[str], cwd: Path) -> int:
    """Run ``argv`` attached to this terminal (tests replace this)."""
    return subprocess.run(argv, cwd=cwd, check=False).returncode


def _branch(home: Home) -> str:
    return load_config(home).clarity.branch


def _verdict(db: Database, run_id: str) -> dict[str, Any]:
    """The outputs of the run's last ``verdict``, ``merge`` and question-check steps."""
    found: dict[str, Any] = {}
    for step in ("verdict", "merge", "check-draft", "check-apply"):
        rows = store.select(
            db, StepExec, "run_id = ? AND step_id = ?", (run_id, step), "started_at DESC"
        )
        if rows and rows[0].output:
            found[step] = rows[0].output
    return found


def _after(db: Database, as_json: bool, *, fail_exit: bool) -> Any:
    """Print the verdict and merge outcome of a finished clarity run; with ``fail_exit``,
    a completed run whose verdict isn't PASS exits 1."""

    def after(detail: dict[str, Any]) -> int | None:
        if detail["status"] != "completed":
            return None
        found = _verdict(db, detail["id"])
        result = (found.get("verdict") or {}).get("result")
        merged = found.get("merge") or {}
        if not as_json and result:
            style = "green" if result == "PASS" else "red"
            line = f"Clarity verdict: [bold {style}]{result}[/bold {style}]"
            if merged.get("merged"):
                line += "\nMerged into the default branch. Push it when you're ready."
            elif result == "PASS" and merged.get("pending_reason"):
                line += f"\nNot merged yet: {merged['pending_reason']}"
            console.print(line, highlight=False, soft_wrap=True)
        # the latest check: the one after the last apply when there was one
        checks = found.get("check-apply") or found.get("check-draft") or {}
        if not as_json and checks.get("count"):
            _print_problems(checks["problems"])
        return 1 if fail_exit and result != "PASS" else None

    return after


def _print_problems(problems: list[str]) -> None:
    count = len(problems)
    console.print(f"Question checks: {count} problem{'' if count == 1 else 's'}", style="yellow")
    for problem in problems:
        console.print(f"  - {problem}", highlight=False, soft_wrap=True, markup=False)


def _start_validate(
    db: Database, home: Home, target: Repo, *, detach: bool, as_json: bool, verbose: bool
) -> None:
    progress = None if as_json or detach else Progress(verbose)
    runner = _make_runner(db, home, interactive=False, progress=progress)
    created = runner.create_run(target, "clarity-validate")
    follow(
        db,
        home,
        runner,
        target,
        created,
        detach=detach,
        as_json=as_json,
        progress=progress,
        after=_after(db, as_json, fail_exit=True),
    )


# --------------------------------------------------------------- commands


@app.command("start", hidden=True)
@handle_errors
def start(
    sources: list[str] | None = typer.Argument(
        None, help="Paths or URLs to draft from, passed to /clarity as given."
    ),
    mode: Mode = typer.Option(Mode.MIXED, "--mode", help="mixed, auto or interactive."),
    repo: str | None = typer.Option(None, "--repo", help=REPO_HELP),
    detach: bool = typer.Option(False, "--detach", "-d", help=DETACH_HELP),
    interactive: bool | None = typer.Option(
        None,
        "--interactive/--no-interactive",
        help="Ask the questions here (default: when on a terminal); otherwise the run pauses.",
    ),
    verbose: bool = typer.Option(False, "--verbose", "-v", help="Show each tool call."),
    as_json: bool = typer.Option(False, "--json", help=JSON_HELP),
) -> None:
    """Start a clarity run (mixed by default)."""
    words = list(sources or [])
    if mode is Mode.INTERACTIVE:
        _interactive(words, repo, detach=detach, as_json=as_json, verbose=verbose)
        return
    ask = _is_interactive(interactive, as_json) and not detach
    progress = None if as_json or detach else Progress(verbose)
    with open_store() as (home, db):
        target = registry.resolve_repo(db, repo, Path.cwd())
        runner = _make_runner(db, home, interactive=ask, progress=progress)
        refuse_failed_brainstorm(db, target)
        given, notes = service.clarity_sources(home, target, _branch(home), words)
        inputs = {"sources": " ".join(given), "mode": mode.value}
        created = runner.create_run(target, "clarity", inputs)
        follow(
            db,
            home,
            runner,
            target,
            created,
            detach=detach,
            as_json=as_json,
            progress=progress,
            warnings=[*notes, *runner.last_warnings],
            after=_after(db, as_json, fail_exit=False),
        )


def refuse_failed_brainstorm(db: Database, target: Repo) -> None:
    """Refuse while a failed brainstorm holds the foundation lock, naming the fix (the
    runner's own refusal covers every other run)."""
    found = service.foundation_run(db, target)
    if (
        found is not None
        and found.workflow_id == service.BRAINSTORM
        and found.status is RunStatus.FAILED
    ):
        raise RunError(
            f"Brainstorm {found.id} stopped with an error; continue it with"
            f" compose brainstorm, or compose abort {found.id}"
        )


def refuse_foundation(db: Database, target: Repo) -> None:
    """Refuse while any run holds the repo's foundation lock."""
    refuse_failed_brainstorm(db, target)
    active = service.foundation_run(db, target)
    if active is not None:
        raise RunError(
            f"Repo {target.name} already has an active foundation run"
            f" ({active.id}, {active.workflow_id}); answer it, or compose abort {active.id}"
        )


def _conversation(
    home: Home,
    sources: list[str],
    *,
    skill: str = "clarity",
    extra: tuple[str, ...] = ("interactive",),
) -> tuple[str, list[str]]:
    """The program ``/<skill> <sources> <extra>`` runs in, and its command: Copilot when
    it is the default engine, otherwise Claude Code."""
    task = EngineTask.skill(skill, " ".join([*sources, *extra]))
    if load_config(home).defaults.engine == "copilot":
        copilot = copilot_installer.cli_path()
        if copilot is None:
            raise RunError("GitHub Copilot CLI (copilot) is not installed; see compose check")
        return "Copilot", [copilot, "-i", by_name(task)]
    claude = installer.cli_path()
    if claude is None:
        raise RunError("Claude Code (claude) is not installed; see compose check")
    return "Claude Code", [claude, task.label]


def _interactive(
    sources: list[str], repo: str | None, *, detach: bool, as_json: bool, verbose: bool
) -> None:
    """``/clarity … interactive`` as a conversation in the clarity worktree, then validate."""
    if detach:
        raise RunError("--mode interactive is a conversation; it can't run with --detach")
    if not _has_tty():
        raise RunError(
            "--mode interactive needs a terminal (it starts a conversation with the engine);"
            " use --mode mixed or --mode auto here"
        )
    with open_store() as (home, db):
        program, argv = _conversation(home, sources)
        target = registry.resolve_repo(db, repo, Path.cwd())
        recover_stale_runs(db, home)
        refuse_foundation(db, target)
        worktree = clarity_branch.ensure_worktree(home, target, branch=_branch(home))
        given, notes = service.clarity_sources(home, target, _branch(home), sources)
        for note in notes:
            err_console.print(f"warning: {note}", highlight=False)
        program, argv = _conversation(home, given)
        installer.install(worktree, worktree=True)
        if not as_json:
            console.print(f"Starting {program} in {worktree}", highlight=False)
        _attached(argv, worktree)
        _start_validate(db, home, target, detach=False, as_json=as_json, verbose=verbose)


def _brainstorm_line(info: dict[str, Any]) -> str:
    run = info.get("active_run")
    if run:
        turn = info.get("turn")
        where = f"run {run['id']}" + (f", turn {turn}" if turn is not None else "")
        return f"Brainstorm: in progress ({where})"
    summary = info["summary"]
    if not summary["exists"]:
        return "Brainstorm: none"
    if not summary.get("recorded"):
        return "Brainstorm: draft, not approved (finish it with compose brainstorm)"
    done = "accounted for" if info["accounted"] else "not yet accounted for by clarity"
    return f"Brainstorm: approved revision {summary['revision']}, {done}"


@app.command("status")
@handle_errors
def status(
    repo: str | None = typer.Option(None, "--repo", help=REPO_HELP),
    as_json: bool = typer.Option(False, "--json", help=JSON_HELP),
) -> None:
    """Documents, verdict, open questions and constitution currency (no model call)."""
    with open_store() as (home, db):
        target = registry.resolve_repo(db, repo, Path.cwd())
        recover_stale_runs(db, home)
        data = service.status(db, home, target, _branch(home))
    if as_json:
        print_json(data)
        return
    if not data["started"]:
        console.print("Clarity hasn't started here. Start it with: compose clarity <sources>")
    else:
        table = Table("document", "status")
        for path, state in data["documents"].items():
            table.add_row(path, state)
        console.print(table)
        found = data["verdict"]
        if found is None:
            console.print("Verdict: none recorded yet")
        else:
            current = "current" if found["current"] else "stale (documents changed since)"
            console.print(f"Verdict: {found['result']}, {current}", highlight=False)
        q = data["questions"]
        console.print(f"Questions: {q['pending']} pending", highlight=False)
        stamp = "current" if data["constitution"]["current"] else "out of date"
        console.print(f"Constitution: {stamp}", highlight=False)
        if data["coverage"]:
            console.print(coverage.counts_line(data["coverage"]), highlight=False)
    if data["active_run"]:
        run = data["active_run"]
        console.print(f"Active run {run['id']}: ", styled(run["status"]), highlight=False)
    console.print(_brainstorm_line(data["brainstorm"]), highlight=False)
    build = data["build"]
    if build["ok"]:
        console.print("compose build: ready", style="green")
    for problem in build["problems"]:
        console.print(
            f"compose build: refused — {problem['message']} Fix: {problem['fix']}",
            style="red",
            highlight=False,
            soft_wrap=True,
        )


@app.command("questions")
@handle_errors
def questions_(
    repo: str | None = typer.Option(None, "--repo", help=REPO_HELP),
    as_json: bool = typer.Option(False, "--json", help=JSON_HELP),
) -> None:
    """The repo's pending questions, in the order they're asked."""
    with open_store() as (home, db):
        target = registry.resolve_repo(db, repo, Path.cwd())
        found = service.pending(home, target, _branch(home))
    if as_json:
        print_json([q.model_dump(mode="json") for q in found])
        return
    if not found:
        console.print("No pending questions.")
        return
    table = Table("id", "kind", "document", "question", "options", "recommended")
    for q in found:
        options = " | ".join(q.options)
        if q.approver:
            options += f" (approver: {q.approver})"
        text = "\n".join([q.question, *(f"• {d}" for d in q.details)])
        table.add_row(q.id, q.kind, q.document or "", text, options, q.recommended or "")
    console.print(table)
    console.print(
        'Answer with: compose clarity answer <ID> "<answer>" (an option or your own words)',
        highlight=False,
    )


@app.command("answer")
@handle_errors
def answer(
    question_id: str = typer.Argument(..., metavar="ID", help="Question id (e.g. Q-007)."),
    text: str = typer.Argument(..., metavar="ANSWER", help="The answer."),
    by: str | None = typer.Option(None, "--by", help="Who answers (default: git user name)."),
    resume: bool = typer.Option(
        True, "--resume/--no-resume", help="Resume the paused clarity run when it can go on."
    ),
    repo: str | None = typer.Option(None, "--repo", help=REPO_HELP),
    detach: bool = typer.Option(False, "--detach", "-d", help="Resume in the background."),
    verbose: bool = typer.Option(False, "--verbose", "-v", help="Show each tool call."),
    as_json: bool = typer.Option(False, "--json", help=JSON_HELP),
) -> None:
    """Record an answer; resume the paused clarity run once nothing it asked is pending."""
    with open_store() as (home, db):
        target = registry.resolve_repo(db, repo, Path.cwd())
        recover_stale_runs(db, home)
        who = by or answerer(Path(target.path))
        done = service.answer(db, home, target, _branch(home), {question_id: text}, who)
        recorded = [q.id for q in done.recorded]
        run = done.resumable if resume else None
        if run is None:
            left = len(service.pending(home, target, _branch(home)))
            if as_json:
                print_json({"recorded": recorded, "resumed_run": None, "pending": left})
            else:
                console.print(f"Recorded {question_id} ({who}); {left} pending.", highlight=False)
            return
        progress = None if as_json or detach else Progress(verbose)
        runner = _make_runner(db, home, interactive=False, progress=progress)
        runner.prepare_resume(run.id)
        if detach:
            pid = spawn(home, run.id, Path(target.path))
            if as_json:
                print_json({"recorded": recorded, "resumed_run": run.id, "pid": pid})
            else:
                console.print(
                    f"Recorded {question_id}; resumed run [bold]{run.id}[/bold] in the"
                    f" background.\nFollow it with: compose status {run.id}",
                    highlight=False,
                )
            return
        if not as_json:
            console.print(f"Recorded {question_id}; resuming run {run.id}", highlight=False)
        run_foreground(runner, run.id, progress)
        _finish(db, home, run.id, as_json, after=_after(db, as_json, fail_exit=False))


@app.command("check")
@handle_errors
def check(
    directory: Path = typer.Option(
        Path("."), "--dir", help="The project folder that holds .clarity/ (default: here)."
    ),
    as_json: bool = typer.Option(False, "--json", help=JSON_HELP),
) -> None:
    """Check the coverage record and the pending questions against the manifest's areas
    (no model call). Reads the folder as it is on disk: no registered repo is needed.
    Exits 1 when there are problems, 2 when there is no .clarity/ folder."""
    clarity = directory / CLARITY_DIR
    if not clarity.is_dir():
        err_console.print(f"No {CLARITY_DIR}/ folder in {directory.resolve()}", highlight=False)
        raise typer.Exit(2)
    problems = coverage.check(clarity)
    found = coverage.counts(clarity)
    if as_json:
        print_json({"ok": not problems, "problems": problems, "counts": found})
    elif problems:
        _print_problems(problems)
    else:
        console.print("Question checks: ok")
    if found and not as_json:
        console.print(coverage.counts_line(found), highlight=False)
    if problems:
        raise typer.Exit(1)


@app.command("validate")
@handle_errors
def validate(
    repo: str | None = typer.Option(None, "--repo", help=REPO_HELP),
    detach: bool = typer.Option(False, "--detach", "-d", help=DETACH_HELP),
    verbose: bool = typer.Option(False, "--verbose", "-v", help="Show each tool call."),
    as_json: bool = typer.Option(False, "--json", help=JSON_HELP),
) -> None:
    """Run /clarity-validate as a tracked run; on PASS, refresh the constitution and merge.
    Exits 1 on FAIL."""
    with open_store() as (home, db):
        target = registry.resolve_repo(db, repo, Path.cwd())
        _start_validate(db, home, target, detach=detach, as_json=as_json, verbose=verbose)


@app.command("merge")
@handle_errors
def merge(
    repo: str | None = typer.Option(None, "--repo", help=REPO_HELP),
    as_json: bool = typer.Option(False, "--json", help=JSON_HELP),
) -> None:
    """Retry merging a passing clarity branch into the default branch. Exits 1 if pending."""
    with open_store() as (home, db):
        target = registry.resolve_repo(db, repo, Path.cwd())
        recover_stale_runs(db, home)
        outcome = service.merge(db, home, target, _branch(home))
        base = clarity_branch.default_branch(target)
    if as_json:
        print_json({"merged": outcome.merged, "pending_reason": outcome.pending_reason})
    elif outcome.merged:
        console.print(f"Merged into {base}. Push it when ready.", highlight=False)
    else:
        err_console.print(
            f"[yellow]merge pending:[/yellow] {outcome.pending_reason}",
            highlight=False,
            soft_wrap=True,
        )
    if not outcome.merged:
        raise typer.Exit(1)
