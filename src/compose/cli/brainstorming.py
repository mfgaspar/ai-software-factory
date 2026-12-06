"""``compose brainstorming``: talk the design through before consolidation, as a tracked run.

``compose brainstorming [SOURCES…]`` starts a brainstorming session, or continues the repo's paused
or failed one; a first word that isn't a subcommand (``say``, ``status``) is taken as a source.
``say`` answers a brainstorming session waiting for a message; ``handoff start`` / ``handoff
keep-talking`` decides the handoff once the reviewer has passed the design summary (in chat mode it
is asked at the prompt); ``status`` shows where it stands.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from enum import StrEnum
from pathlib import Path

import typer
from rich.markup import escape

from compose.cli.common import (
    _SourcesGroup,
    console,
    err_console,
    handle_errors,
    open_store,
    print_json,
)
from compose.cli.consolidation import (
    REPO_HELP,
    _attached,
    _brainstorming_line,
    _branch,
    _conversation,
    _has_tty,
    refuse_foundation,
)
from compose.cli.runs import JSON_HELP, Progress, _finish, _make_runner, run_foreground
from compose.consolidation import branch as consolidation_branch
from compose.consolidation import design, service
from compose.core import store
from compose.core.db import Database
from compose.core.home import Home
from compose.core.models import Repo, Run, RunStatus, StepExec
from compose.engines.claude import install as installer
from compose.repos import registry
from compose.runner.errors import RunAborted, RunError
from compose.runner.recovery import recover_stale_runs
from compose.runner.steps.questions import answerer
from compose.tracking import views

SKILL = "consolidation-brainstorming"
WORKFLOW = "brainstorming"
CHECK_WORKFLOW = "brainstorming-check"  # after --mode interactive: check, approve, commit
PAUSED = 'Paused. Continue with compose brainstorming or compose brainstorming say "…"'
SAY_HINT = 'Answer with: compose brainstorming say "…"'
HANDOFF_HINT = (
    "Start Fidelity Consolidation with: compose brainstorming handoff start"
    " (or go on with: compose brainstorming handoff keep-talking)"
)
HANDOFF_ASK = "[bold]Start Fidelity Consolidation?[/bold] [s]tart / [k]eep talking (empty: later) "
ABORT = "/abort"


class Mode(StrEnum):
    CHAT = "chat"
    INTERACTIVE = "interactive"


class Handoff(StrEnum):
    START = "start"
    KEEP_TALKING = "keep-talking"


app = typer.Typer(
    cls=_SourcesGroup,
    help="Talk the design through before consolidation: compose brainstorming [SOURCES...]"
    " [--mode chat|interactive] starts or continues one (options: compose brainstorming start"
    ' --help); compose brainstorming say "…" answers it; a source named like a subcommand'
    " needs ./.",
)


def _print_reply(reply: str) -> None:
    """The model's reply, printed as text: brackets in it are not Rich markup."""
    console.print(f"[bold cyan]agent>[/bold cyan] {escape(reply)}", highlight=False, soft_wrap=True)


def _prompt(progress: Progress | None) -> Callable[[str], str | None]:
    """Show the last reply and read the person's next message: None (empty input or EOF)
    leaves the run paused, ``/abort`` aborts it."""

    def ask(reply: str) -> str | None:
        if progress is not None:
            progress.pause()
        _print_reply(reply)
        try:
            text = console.input("[bold]you>[/bold] ")
        except EOFError:
            text = ""
        if text.strip() == ABORT:
            raise RunAborted("aborted at the prompt")
        if not text.strip():
            console.print(PAUSED, highlight=False)
            return None
        return text

    return ask


def _print_handoff(recap: str, fixes: list[str]) -> None:
    """The handoff card on a terminal: the reviewed summary and the reviewer's fixes."""
    console.print("[bold]Ready for Fidelity Consolidation?[/bold]", highlight=False)
    console.print(escape(recap), highlight=False, soft_wrap=True)
    if fixes:
        console.print("The reviewer fixed:", highlight=False)
        for fix in fixes:
            console.print(f"  - {fix}", highlight=False, soft_wrap=True, markup=False)


def _ask_handoff(progress: Progress | None) -> Callable[[str, list[str]], str | None]:
    """Show the handoff card and read the decision: ``start``, ``keep_talking``, or None
    (empty input or EOF) to leave the run paused on the card; ``/abort`` aborts it."""

    def ask(recap: str, fixes: list[str]) -> str | None:
        if progress is not None:
            progress.pause()
        _print_handoff(recap, fixes)
        while True:
            try:
                text = console.input(HANDOFF_ASK).strip().lower()
            except EOFError:
                text = ""
            if text == ABORT:
                raise RunAborted("aborted at the prompt")
            if not text:
                console.print(HANDOFF_HINT, highlight=False)
                return None
            if text in ("s", "start"):
                return "start"
            if text in ("k", "keep talking", "keep-talking"):
                return "keep_talking"

    return ask


def _worktree(home: Home, target: Repo) -> Path:
    return service.workdir(home, target, _branch(home)) or Path(target.path)


def _brainstorming(db: Database, target: Repo) -> Run | None:
    """The run holding the foundation lock when it is a brainstorming session; any other holder is
    refused."""
    found = service.foundation_run(db, target)
    if found is not None and found.workflow_id != WORKFLOW:
        refuse_foundation(db, target)
    return found


def _report(db: Database, home: Home, run_id: str, as_json: bool, *, chat: bool) -> None:
    """A run waiting for a message: its reply (already shown in chat); otherwise the
    outcome, with the last reply of a completed run, and its exit code."""
    run = views.get_run(db, run_id)
    card = views.waiting_handoff(home, run)
    if card is not None:
        if as_json:
            print_json(
                {
                    "run_id": run.id,
                    "handoff": card.get("handoff"),
                    "recap_markdown": card.get("recap_markdown"),
                    "fixes": card.get("fixes"),
                    "status": run.status.value,
                }
            )
        elif not chat:  # chat mode has shown the card at the prompt
            _print_handoff(str(card.get("recap_markdown") or ""), list(card["fixes"]))
            console.print(HANDOFF_HINT, highlight=False)
        return
    waiting = views.waiting_message(home, run)
    if waiting is None:
        said = [s for s in views.conversation(home, run) if s["from"] == "agent"]
        if not as_json and run.status is RunStatus.COMPLETED and said:
            _print_reply(str(said[-1]["text"] or ""))
        _finish(db, home, run_id, as_json)
        return
    if as_json:
        print_json(
            {
                "run_id": run.id,
                "turn": waiting.get("turn"),
                "reply": waiting.get("reply"),
                "status": run.status.value,
            }
        )
    elif not chat:
        _print_reply(str(waiting.get("reply") or ""))
        console.print(SAY_HINT, highlight=False)


# --------------------------------------------------------------- commands


@app.command("start", hidden=True)
@handle_errors
def start(
    sources: list[str] | None = typer.Argument(
        None, help="Paths or URLs to start from, passed to /consolidation-brainstorming as given."
    ),
    mode: Mode = typer.Option(Mode.CHAT, "--mode", help="chat or interactive."),
    repo: str | None = typer.Option(None, "--repo", help=REPO_HELP),
    detach: bool = typer.Option(
        False, "--detach", "-d", help="Return once the reply is in; answer with say."
    ),
    verbose: bool = typer.Option(False, "--verbose", "-v", help="Show each tool call."),
    as_json: bool = typer.Option(False, "--json", help=JSON_HELP),
) -> None:
    """Start a brainstorming session, or continue the paused or failed one."""
    words = list(sources or [])
    if mode is Mode.INTERACTIVE:
        _interactive(words, repo, detach=detach, as_json=as_json, verbose=verbose)
        return
    chat = not (detach or as_json)
    if chat and not _has_tty():
        raise RunError(
            "compose brainstorming is a conversation and needs a terminal; use -d here"
            ' and answer with compose brainstorming say "…"'
        )
    progress = None if as_json else Progress(verbose)
    with open_store() as (home, db):
        target = registry.resolve_repo(db, repo, Path.cwd())
        runner = _make_runner(db, home, interactive=chat, progress=progress)
        if chat:
            runner.interaction = replace(
                runner.interaction,
                ask_message=_prompt(progress),
                ask_handoff=_ask_handoff(progress),
            )
        found = _brainstorming(db, target)
        if found is None:
            inputs = {"sources": " ".join(words), "opening": "", "reasoning": ""}
            run_id = runner.create_run(target, WORKFLOW, inputs).id
        else:
            run_id = found.id
            if words:
                err_console.print(
                    f"warning: the sources are ignored: continuing brainstorming {run_id},"
                    " which keeps the sources it started with",
                    highlight=False,
                    soft_wrap=True,
                    markup=False,
                )
            waits = views.waiting_message(home, found) or views.waiting_handoff(home, found)
            if not chat and waits is not None:
                _report(db, home, run_id, as_json, chat=False)  # nothing to run until a message
                return
            if not as_json:
                console.print(f"Continuing brainstorming {run_id}", highlight=False)
            runner.prepare_resume(run_id)
        run_foreground(runner, run_id, progress)
        _report(db, home, run_id, as_json, chat=chat)


@app.command("say")
@handle_errors
def say(
    message: str = typer.Argument(..., metavar="MESSAGE", help="Your next message."),
    repo: str | None = typer.Option(None, "--repo", help=REPO_HELP),
    verbose: bool = typer.Option(False, "--verbose", "-v", help="Show each tool call."),
    as_json: bool = typer.Option(False, "--json", help=JSON_HELP),
) -> None:
    """Answer the brainstorming waiting for a message: one turn, then its reply."""
    if not message.strip():
        err_console.print("[red]error:[/red] nothing to say", highlight=False)
        raise typer.Exit(1)
    progress = None if as_json else Progress(verbose)
    with open_store() as (home, db):
        target = registry.resolve_repo(db, repo, Path.cwd())
        runner = _make_runner(db, home, interactive=False, progress=progress)
        found = service.foundation_run(db, target)
        failed = found is not None and found.status is RunStatus.FAILED
        if found is not None and views.waiting_handoff(home, found) is not None:
            raise RunError(
                f"The brainstorming in {target.name} is waiting for the handoff decision, not a"
                " message: compose brainstorming handoff start, or compose brainstorming handoff"
                " keep-talking"
            )
        if (
            found is None
            or found.workflow_id != WORKFLOW
            or not (failed or views.waiting_message(home, found) is not None)
        ):
            raise RunError(f"No brainstorming session is waiting for a message in {target.name}")
        if failed:  # rerun the failed turn first; the message is the turn after it
            if not as_json:
                console.print(f"Continuing brainstorming {found.id}", highlight=False)
            runner.prepare_resume(found.id)
            run_foreground(runner, found.id, progress)
            if views.waiting_message(home, views.get_run(db, found.id)) is None:
                if not as_json:
                    err_console.print(
                        "The brainstorming didn't stop for a message; yours was not sent.",
                        highlight=False,
                    )
                _report(db, home, found.id, as_json, chat=False)
                return
        runner.prepare_resume(found.id, message=message, by=answerer(_worktree(home, target)))
        run_foreground(runner, found.id, progress)
        _report(db, home, found.id, as_json, chat=False)


@app.command("handoff")
@handle_errors
def handoff(
    choice: Handoff = typer.Argument(
        ...,
        help="start: approve the design summary for Fidelity Consolidation; keep-talking: go on.",
    ),
    repo: str | None = typer.Option(None, "--repo", help=REPO_HELP),
    verbose: bool = typer.Option(False, "--verbose", "-v", help="Show each tool call."),
    as_json: bool = typer.Option(False, "--json", help=JSON_HELP),
) -> None:
    """Decide the handoff once the reviewer has passed the design summary: start records
    your approval (then run compose consolidation); keep-talking waits for your next message."""
    progress = None if as_json else Progress(verbose)
    with open_store() as (home, db):
        target = registry.resolve_repo(db, repo, Path.cwd())
        found = service.foundation_run(db, target)
        if (
            found is None
            or found.workflow_id != WORKFLOW
            or views.waiting_handoff(home, found) is None
        ):
            raise RunError(
                f"No brainstorming session is waiting for the handoff decision in {target.name}"
            )
        runner = _make_runner(db, home, interactive=False, progress=progress)
        decision = "start" if choice is Handoff.START else "keep_talking"
        runner.prepare_resume(found.id, handoff=decision, by=answerer(_worktree(home, target)))
        run_foreground(runner, found.id, progress)
        done = views.get_run(db, found.id).status is RunStatus.COMPLETED
        if done and not as_json:
            console.print(
                "Design summary approved. Fidelity Consolidation is next: compose consolidation"
            )
        _report(db, home, found.id, as_json, chat=False)


@app.command("status")
@handle_errors
def status(
    repo: str | None = typer.Option(None, "--repo", help=REPO_HELP),
    as_json: bool = typer.Option(False, "--json", help=JSON_HELP),
) -> None:
    """The design summary, the brainstorming running and whether consolidation accounts for it."""
    with open_store() as (home, db):
        target = registry.resolve_repo(db, repo, Path.cwd())
        recover_stale_runs(db, home)
        data = service.brainstorming_status(db, home, target, _branch(home))
    if as_json:
        print_json(data)
        return
    console.print(_brainstorming_line(data), highlight=False)
    if data["active_run"] and data["active_run"]["status"] == RunStatus.PAUSED.value:
        console.print(SAY_HINT, highlight=False)


def _interactive(
    sources: list[str], repo: str | None, *, detach: bool, as_json: bool, verbose: bool
) -> None:
    """``/consolidation-brainstorming`` attached to this terminal, then a tracked
    ``brainstorming-check`` run checks, approves and commits the summary. No per-turn tracking."""
    if detach:
        raise RunError("--mode interactive is a conversation; it can't run with --detach")
    if not _has_tty():
        raise RunError(
            "--mode interactive needs a terminal; without one use compose brainstorming -d "
            "(chat mode)"
        )
    with open_store() as (home, db):
        program, argv = _conversation(home, sources, skill=SKILL, extra=())
        target = registry.resolve_repo(db, repo, Path.cwd())
        recover_stale_runs(db, home)
        refuse_foundation(db, target)
        service.migrate(db, home, target, _branch(home))  # before the skill reads .clarity/
        worktree = consolidation_branch.ensure_worktree(home, target, branch=_branch(home))
        installer.install(worktree, worktree=True)
        path = design.prepare(worktree)
        if not as_json:
            console.print(f"Starting {program} in {worktree}", highlight=False)
        _attached(argv, worktree)
        progress = None if as_json else Progress(verbose)
        runner = _make_runner(db, home, interactive=False, progress=progress)
        created = runner.create_run(target, CHECK_WORKFLOW)
        run_foreground(runner, created.id, progress)
        moved = consolidation_branch.worktree_path(home, target).resolve()  # moved meanwhile?
        path = moved / path.relative_to(worktree)
        _after_check(db, home, created.id, moved, path, as_json)


def _after_check(
    db: Database, home: Home, run_id: str, worktree: Path, path: Path, as_json: bool
) -> None:
    """Report the ``brainstorming-check`` run: the revision it recorded, else why not (the
    working file kept as a draft, exit 1)."""
    run = views.get_run(db, run_id)
    rows = store.select(db, StepExec, "run_id = ? AND step_id = ?", (run_id, "check"))
    if run.status is not RunStatus.COMPLETED or not rows or rows[0].output is None:
        _finish(db, home, run_id, as_json)
        return
    check = rows[0].output
    shown = path.relative_to(worktree)
    problems = [str(p) for p in check.get("problems") or []]
    if check.get("ok"):
        summary = design.load(worktree / design.DESIGN_FILE)
        revision = summary.revision if summary is not None else None
        if as_json:
            print_json({"run_id": run_id, "approved": True, "revision": revision, "problems": []})
        else:
            console.print(
                f"Design summary approved: revision {revision}, committed on the consolidation "
                f"branch"
                f" (run {run_id}).",
                highlight=False,
            )
        return
    if as_json:
        print_json({"run_id": run_id, "approved": False, "problems": problems, "file": str(shown)})
    elif problems:
        console.print(f"{shown} has problems; the draft is kept:", style="yellow")
        for problem in problems:
            console.print(f"  - {problem}", highlight=False, soft_wrap=True, markup=False)
    else:
        console.print(f"{shown}: not approved; the draft is kept", highlight=False)
    raise typer.Exit(1)
