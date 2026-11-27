"""Serve the real compose API with a scripted fake engine and seeded data.

    uv run python app/dev/demo_server.py [--port 8765] [--home DIR] [--no-seed] [--idle]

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
"""

from __future__ import annotations

import argparse
import hashlib
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import textwrap
import threading
import time
from pathlib import Path
from typing import Any

import httpx
import uvicorn

from compose.api.app import create_app
from compose.core.home import HOME_ENV, ensure_home
from compose.engines.base import EngineOptions, EngineTask, Usage
from compose.engines.fake import Act, FakeEngine, Script
from compose.engines.registry import EngineRegistry

BILLING = "billing-engine-v2"
PAYMENTS = "payments-api"
TEST_COMMAND = "python3 -m unittest discover -q"
CORS = ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173"]
MARK = re.compile(r"\[demo:(gate|fail|unconverged|slow)\]")
IDLE = False  # set by --idle: slow steps wait forever


# --------------------------------------------------------------------------- fake engine


def _rng(*parts: str) -> random.Random:
    seed = hashlib.sha256("|".join(parts).encode()).hexdigest()
    return random.Random(int(seed[:12], 16))


class Steps:
    """The scripts for every built-in skill. Behaviour comes from the marker in the work
    item's spec, which reaches the engine as the args of specify/assess and is then read
    back from the feature's spec.md / assessment.md."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.first_run: dict[str, str] = {}  # feature -> its first run (later ones are retries)
        self.attempts: dict[str, int] = {}  # run -> fix/converge rounds so far

    # ------------------------------------------------------------------ helpers

    def __call__(self, task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        feature = options.env.get("COMPOSE_FEATURE", "000-demo")
        run_id = options.env.get("COMPOSE_RUN_ID", "run")
        with self.lock:
            first = self.first_run.setdefault(feature, run_id)
        ctx = Ctx(task, cwd, feature, run_id, retry=first != run_id, steps=self)
        handler = HANDLERS.get(task.text)
        if handler is None:
            return Script([*ctx.think(f"Running {task.text}."), ctx.say("Done."), ctx.cost(0.03)])
        return handler(ctx)

    def bump(self, run_id: str) -> int:
        with self.lock:
            self.attempts[run_id] = self.attempts.get(run_id, 0) + 1
            return self.attempts[run_id]


class Ctx:
    def __init__(
        self, task: EngineTask, cwd: Path, feature: str, run_id: str, *, retry: bool, steps: Steps
    ) -> None:
        self.task = task
        self.cwd = cwd
        self.feature = feature
        self.run_id = run_id
        self.retry = retry
        self.steps = steps
        self.dir = f"specs/{feature}"
        self.rng = _rng(feature, run_id, task.text, task.args or "")
        self.slug = feature.split("-", 1)[-1] if "-" in feature else feature
        self.module = self.slug.replace("-", "_")[:40] or "feature"
        self.mode = self._mode()
        self.pkg = "billing" if (cwd / "billing").is_dir() else "payments"

    def _mode(self) -> str:
        found = MARK.search(self.task.args or "")
        if found:
            return found.group(1)
        for name in ("spec.md", "assessment.md"):
            path = self.cwd / self.dir / name
            if path.exists():
                found = MARK.search(path.read_text())
                if found:
                    return found.group(1)
        return "ok"

    def read(self, rel: str) -> str:
        path = self.cwd / rel
        return path.read_text() if path.exists() else ""

    def pause(self, low: float = 0.3, high: float = 1.2) -> float:
        return round(self.rng.uniform(low, high), 2)

    def say(self, text: str, *, sleep: float | None = None) -> Act:
        return Act(say=text, sleep=self.pause() if sleep is None else sleep)

    def think(self, text: str) -> list[Act]:
        return [Act(say=text, sleep=self.pause(0.3, 0.8))]

    def tool(self, name: str, inputs: dict[str, Any], output: str, **kw: Any) -> Act:
        return Act(tool=name, tool_input=inputs, tool_output=output, sleep=self.pause(), **kw)

    def read_file(self, rel: str) -> Act:
        text = self.read(rel) or f"(file {rel})"
        lines = text.splitlines()
        shown = "\n".join(f"{i + 1:>4}\t{line}" for i, line in enumerate(lines[:40]))
        return self.tool("Read", {"file_path": rel}, shown or "(empty file)")

    def grep(self, pattern: str, path: str = "billing") -> Act:
        hits = []
        root = self.cwd / path
        if root.exists():
            for file in sorted(root.rglob("*.py"))[:12]:
                for n, line in enumerate(file.read_text().splitlines(), 1):
                    if re.search(pattern, line, re.I):
                        hits.append(f"{file.relative_to(self.cwd)}:{n}:{line.strip()}")
        out = "\n".join(hits[:12]) or "No matches found"
        return self.tool("Grep", {"pattern": pattern, "path": path, "output_mode": "content"}, out)

    def bash(self, command: str, output: str, *, error: bool = False) -> Act:
        return self.tool(
            "Bash", {"command": command, "description": command[:40]}, output, tool_error=error
        )

    def write(self, rel: str, content: str) -> Act:
        lines = content.count("\n") + 1
        return Act(
            tool="Write",
            tool_input={"file_path": rel, "content": content[:400]},
            tool_output=f"File created successfully at: {rel} ({lines} lines)",
            write={rel: content},
            sleep=self.pause(0.4, 1.0),
        )

    def edit(self, rel: str, old: str, new: str, content: str) -> Act:
        return Act(
            tool="Edit",
            tool_input={"file_path": rel, "old_string": old[:200], "new_string": new[:200]},
            tool_output=f"The file {rel} has been updated.",
            write={rel: content},
            sleep=self.pause(0.4, 1.0),
        )

    def cost(self, low: float = 0.02, high: float = 0.4) -> Act:
        usd = round(self.rng.uniform(low, high), 4)
        tokens_in = int(usd * 180_000) + self.rng.randint(200, 2000)
        return Act(
            usage=Usage(
                input_tokens=tokens_in,
                output_tokens=int(tokens_in * self.rng.uniform(0.08, 0.2)),
                cache_read_tokens=int(tokens_in * self.rng.uniform(1.5, 4)),
                cache_write_tokens=int(tokens_in * self.rng.uniform(0.1, 0.4)),
                cost_usd=usd,
                turns=self.rng.randint(3, 14),
            )
        )

    def title(self) -> str:
        return self.slug.replace("-", " ").capitalize()

    def spec_input(self) -> str:
        text = self.read(f"{self.dir}/spec.md") + self.read(f"{self.dir}/assessment.md")
        found = re.search(r"## Input\n+(.+?)(\n\n|$)", text, re.S)
        return found.group(1).strip() if found else self.title()


# ------------------------------------------------------------------ feature skills


def constitution(c: Ctx) -> Script:
    body = CONSTITUTION
    return Script(
        [c.read_file("README.md"), c.write(".compose/memory/constitution.md", body), c.cost()],
        final_text="Constitution written.",
    )


def specify(c: Ctx) -> Script:
    spec_text = (c.task.args or c.title()).strip()
    title = c.title()
    body = textwrap.dedent(f"""\
        # Feature Specification: {title}

        **Feature branch**: `{c.feature}`
        **Status**: Draft

        ## Input

        {spec_text}

        ## User Scenarios

        ### Story 1: Finance operations (P1)
        As a finance operator I want {title.lower()} so that invoices stay correct and
        auditable without manual spreadsheet work.

        **Acceptance**
        1. Given an active subscription, when the billing period closes, then the invoice
           reflects the change exactly once.
        2. Given a replayed event, when it is processed again, then nothing is charged twice.

        ## Functional Requirements

        - **FR-001**: The billing engine MUST apply the rule at invoice finalisation.
        - **FR-002**: Amounts MUST be computed in integer minor units (cents).
        - **FR-003**: Every change MUST be written to the invoice audit log.
        - **FR-004**: The behaviour MUST be covered by unit tests.

        ## Success Criteria

        - **SC-001**: No rounding difference above 1 cent across 10,000 sample invoices.
        - **SC-002**: Finalising an invoice stays under 50 ms at p95.
        """)
    return Script(
        [
            *c.think("Reading the request and the codebase to scope the feature."),
            c.read_file("README.md"),
            c.grep("def |class "),
            c.say(f"Creating the specification for **{title}** in `{c.dir}/spec.md`."),
            c.write(f"{c.dir}/spec.md", body),
            c.say("Spec drafted: 2 user stories, 4 functional requirements, 2 success criteria."),
            c.cost(0.05, 0.25),
        ],
        final_text=f"Spec written to {c.dir}/spec.md",
    )


def clarify(c: Ctx) -> Script:
    rel = f"{c.dir}/spec.md"
    spec = c.read(rel)
    clar = textwrap.dedent("""
        ## Clarifications

        ### Session 1
        - Q: Which currency precision applies? → A: ISO 4217 minor units per currency.
        - Q: Do credit notes count towards the invoice total? → A: Yes, as negative lines.
        - Q: What happens on a replayed webhook? → A: Idempotent by event id; ignored.
        """)
    return Script(
        [
            c.read_file(rel),
            c.say("Found 3 ambiguities worth settling before planning."),
            c.edit(rel, "## User Scenarios", clar + "\n## User Scenarios", spec + clar),
            c.say("Recorded 3 clarifications in the spec. Please review them at the gate."),
            c.cost(0.03, 0.15),
        ],
        final_text="3 clarifications recorded",
    )


def plan(c: Ctx) -> Script:
    body = textwrap.dedent(f"""\
        # Implementation Plan: {c.title()}

        **Branch**: `{c.feature}` | **Spec**: [spec.md](spec.md)

        ## Technical Context

        - **Language**: Python 3.12, standard library only
        - **Storage**: PostgreSQL (invoices, line_items, audit_log)
        - **Testing**: unittest (`{TEST_COMMAND}`)
        - **Constraints**: integer cents everywhere; idempotent event handling

        ## Design

        1. New module `billing/{c.module}.py` with a pure function per rule.
        2. `billing/invoice.py` calls it when an invoice is finalised.
        3. Every applied rule appends an entry to the invoice audit log.

        ## Project Structure

        ```
        billing/
          {c.module}.py      # new
          invoice.py         # finalise() calls the new rule
        tests/
          test_{c.module}.py # new
        ```
        """)
    return Script(
        [
            *c.think("Planning against the existing billing modules."),
            c.read_file(f"{c.dir}/spec.md"),
            c.bash(
                "ls billing tests",
                "billing:\n__init__.py\ninvoice.py\nmoney.py\n"
                "proration.py\ntax.py\nwebhooks.py\n\ntests:\n__init__.py\n"
                "test_invoice.py\ntest_proration.py",
            ),
            c.read_file("billing/invoice.py"),
            c.write(f"{c.dir}/plan.md", body),
            c.say("Plan ready: one new module, one call site, unit tests."),
            c.cost(0.08, 0.35),
        ],
        final_text="Plan written",
    )


def find_skills(c: Ctx) -> Script:
    body = textwrap.dedent("""\
        # Suggested skills

        Searched for skills about Python, unittest and billing domains.

        - `python-testing-patterns`: idioms for unittest suites (1.2k installs, skills.sh).
          Not suggested: the project's own conventions already cover it.

        ## Install
        """)
    return Script(
        [
            c.bash(
                "npx --yes skills find python unittest", "python-testing-patterns  1.2k installs"
            ),
            c.write(f"{c.dir}/skills.md", body),
            c.say("No skill is worth installing for this plan."),
            c.cost(0.02, 0.06),
        ],
        final_text="No skills to install",
    )


def checklist(c: Ctx) -> Script:
    body = (
        "# Requirements checklist\n\n"
        "- [x] CHK001 Amounts in minor units\n- [x] CHK002 Idempotency\n"
    )
    return Script(
        [c.read_file(f"{c.dir}/spec.md"), c.write(f"{c.dir}/checklists/requirements.md", body),
         c.cost(0.02, 0.08)]
    )  # fmt: skip


def tasks(c: Ctx) -> Script:
    m = c.module
    body = textwrap.dedent(f"""\
        # Tasks: {c.title()}

        ## Phase 1: Setup
        - [ ] T001 Create `billing/{m}.py` with the public function signature
        - [ ] T002 [P] Create `tests/test_{m}.py` with fixtures for a monthly subscription

        ## Phase 2: Core
        - [ ] T003 Implement the rule in integer cents (FR-002)
        - [ ] T004 Call it from `billing/invoice.py` on finalise (FR-001)
        - [ ] T005 Append an audit log entry for every applied rule (FR-003)

        ## Phase 3: Polish
        - [ ] T006 Unit tests for the edge cases in the clarifications (FR-004)
        """)
    return Script(
        [
            c.read_file(f"{c.dir}/plan.md"),
            c.write(f"{c.dir}/tasks.md", body),
            c.say("6 tasks in 3 phases; T002 can run in parallel."),
            c.cost(0.03, 0.12),
        ],
        final_text="6 tasks written",
    )


def analyze(c: Ctx) -> Script:
    return Script(
        [
            c.read_file(f"{c.dir}/spec.md"),
            c.read_file(f"{c.dir}/plan.md"),
            c.read_file(f"{c.dir}/tasks.md"),
            c.say(
                "| ID | Severity | Finding |\n|---|---|---|\n"
                "| A1 | LOW | SC-002 (latency) has no task; acceptable for now |\n\n"
                "No critical or high issues. Coverage: 4/4 requirements have tasks."
            ),
            c.cost(0.02, 0.10),
        ],
        final_text="No critical issues",
    )


def _module_code(c: Ctx, note: str = "") -> str:
    return textwrap.dedent(f'''\
        """{c.title()}: the rule applied when an invoice is finalised."""

        from __future__ import annotations


        def apply(cents: int, *, quantity: int = 1) -> int:
            """The amount after the rule, in integer cents.{note}"""
            if quantity < 0:
                raise ValueError("quantity must not be negative")
            return cents * quantity
        ''')


def _module_test(c: Ctx) -> str:
    return textwrap.dedent(f"""\
        import unittest

        from {c.pkg}.{c.module} import apply


        class {c.module.title().replace("_", "")}Test(unittest.TestCase):
            def test_applies_in_cents(self) -> None:
                self.assertEqual(apply(1250, quantity=2), 2500)

            def test_rejects_negative_quantity(self) -> None:
                with self.assertRaises(ValueError):
                    apply(100, quantity=-1)
        """)


def implement(c: Ctx) -> Script:
    if c.task.args and "open tasks" in c.task.args:
        return implement_remaining(c)
    rel = f"{c.dir}/tasks.md"
    task_text = c.read(rel)
    acts = [
        *c.think("Working through tasks.md phase by phase."),
        c.read_file(rel),
        c.read_file("billing/money.py"),
        c.write(f"{c.pkg}/{c.module}.py", _module_code(c)),
        c.say("T001, T003 done: the rule is in place."),
        c.write(f"tests/test_{c.module}.py", _module_test(c)),
    ]
    if c.mode == "slow":
        acts += slow_acts(c)
    if c.mode == "fail":
        acts += [
            c.bash(TEST_COMMAND, "Ran 9 tests in 0.004s\n\nOK"),
            c.say("Wiring the rule into invoice finalisation."),
            c.cost(0.1, 0.3),
        ]
        return Script(
            acts,
            fail="Engine error: API overloaded (529) after 3 retries; the session ended early",
        )
    done = task_text.replace("- [ ]", "- [x]")
    if c.mode == "unconverged":
        # leave the audit-log task open: converge will keep finding it
        done = done.replace("- [x] T005", "- [ ] T005")
    invoice = c.read("billing/invoice.py")
    if invoice:
        hook = f"    # finalise applies billing.{c.module}\n"
        marker = "    invoice.final = True"
        hooked = invoice.replace(marker, hook + marker, 1)
        acts.append(c.edit("billing/invoice.py", marker, hook + marker, hooked))
    acts += [
        c.bash(TEST_COMMAND, "Ran 9 tests in 0.004s\n\nOK"),
        c.edit(rel, "- [ ]", "- [x]", done),
        c.say("All tasks implemented and tests pass." if c.mode != "unconverged"
              else "T005 (audit log) is blocked: the audit table has no schema yet."),
        c.cost(0.15, 0.4),
    ]  # fmt: skip
    return Script(acts, final_text="Implementation done")


def slow_acts(c: Ctx) -> list[Act]:
    """A long implement/fix: 2-5 minutes of steady work (forever with --idle)."""
    acts: list[Act] = []
    files = ["billing/invoice.py", "billing/tax.py", "billing/proration.py", "billing/money.py"]
    rounds = c.rng.randint(30, 60)
    for i in range(rounds):
        kind = i % 4
        if kind == 0:
            acts.append(c.read_file(files[i % len(files)]))
        elif kind == 1:
            acts.append(c.grep(c.rng.choice(["cents", "currency", "invoice", "refund", "def "])))
        elif kind == 2:
            acts.append(c.say(f"Step {i // 4 + 1}: reconciling the line items with the ledger."))
        else:
            acts.append(c.bash(TEST_COMMAND, f"Ran {9 + i // 4} tests in 0.00{i % 9}s\n\nOK"))
        acts[-1].sleep = round(c.rng.uniform(2.0, 5.0), 2)
        if i % 8 == 7:
            acts.append(c.cost(0.01, 0.05))
    if IDLE:
        acts.append(c.say("Waiting for the long-running migration to finish…"))
        acts.append(Act(sleep=10**8))
    return acts


def implement_remaining(c: Ctx) -> Script:
    rel = f"{c.dir}/tasks.md"
    text = c.read(rel)
    if c.mode == "unconverged" and not c.retry:
        n = c.steps.bump(c.run_id + ":impl")
        return Script(
            [
                c.read_file(rel),
                c.write(f"{c.pkg}/{c.module}.py", _module_code(c, f" Attempt {n}.")),
                c.bash("psql -c '\\d audit_log'", 'Did not find any relation named "audit_log".',
                       error=True),
                c.say("Could not finish T005: the audit_log table doesn't exist in this "
                      "environment. Leaving it open."),
                c.cost(0.05, 0.2),
            ],
            final_text="Open tasks remain",
        )  # fmt: skip
    return Script(
        [
            c.read_file(rel),
            c.write(f"{c.pkg}/{c.module}.py", _module_code(c, " Audited.")),
            c.edit(rel, "- [ ]", "- [x]", text.replace("- [ ]", "- [x]")),
            c.say("Closed the remaining open tasks."),
            c.cost(0.05, 0.2),
        ],
        final_text="Remaining tasks done",
    )


def converge(c: Ctx) -> Script:
    rel = f"{c.dir}/tasks.md"
    text = c.read(rel)
    acts = [c.read_file(f"{c.dir}/spec.md"), c.read_file(rel), c.grep("audit")]
    if c.mode == "unconverged" and not c.retry:
        n = c.steps.bump(c.run_id + ":converge")
        line = (
            f"\n## Phase {3 + n}: Convergence\n"
            f"- [ ] T9{n} Write the audit log entry (FR-003 missing)\n"
        )
        acts += [
            c.say("FR-003 isn't met: nothing writes to the audit log on finalise."),
            c.edit(rel, "", line, text + line),
            c.cost(0.04, 0.15),
        ]
        return Script(acts, final_text="1 gap found")
    acts += [
        c.say("CONVERGED: the code meets the spec, plan and tasks."),
        c.cost(0.03, 0.1),
    ]
    return Script(acts, final_text="CONVERGED")


# ---------------------------------------------------------------------- bug skills


def assess(c: Ctx) -> Script:
    report = (c.task.args or "").strip()
    body = textwrap.dedent(f"""\
        # Bug assessment: {c.title()}

        ## Input

        {report}

        ## Reproduction
        1. Create a monthly subscription for 1000 cents.
        2. Cancel after 1 day of a 3-day period.
        3. Observe the prorated amount on the credit note.

        ## Root cause (likely)
        `billing/proration.py` divides before multiplying in one branch, so the remainder is
        lost and rounding goes the wrong way.

        ## Proposed fix
        Multiply first, round half-even once, and add a regression test.

        ## Risk
        Low: one function, covered by `tests/test_proration.py`.
        """)
    return Script(
        [
            *c.think("Reproducing the report against the code."),
            c.grep("round|cents"),
            c.read_file("billing/proration.py"),
            c.bash("git log --oneline -5 -- billing/proration.py",
                   "a1b2c3d Proration for mid-cycle upgrades\n9f8e7d6 Initial billing engine"),
            c.write(f"{c.dir}/assessment.md", body),
            c.say(f"Assessment written to `{c.dir}/assessment.md`. Please review it."),
            c.cost(0.04, 0.2),
        ],
        final_text="Assessment written",
    )  # fmt: skip


def bug_fix(c: Ctx) -> Script:
    n = c.steps.bump(c.run_id + ":fix")
    test = f"tests/test_regression_{c.feature.split('-')[0]}.py"
    broken = c.mode == "unconverged" and not c.retry
    if c.pkg == "billing":
        target, expected = "billing/proration.py", 334 if broken else 333
        call = "prorate_cents(1000, days_used=1, days_in_period=3)"
        imports = "from billing.proration import prorate_cents"
    else:
        target, expected = "payments/api.py", 501 if broken else 500
        call = 'charge(500, "card")["amount"]'
        imports = "from payments.api import charge"
    regression = textwrap.dedent(f"""\
        import unittest

        {imports}


        class RegressionTest(unittest.TestCase):
            # {c.feature}, attempt {n}
            def test_regression(self) -> None:
                self.assertEqual({call}, {expected})
        """)
    acts = [
        c.read_file(f"{c.dir}/assessment.md"),
        c.read_file(target),
        c.write(test, regression),
    ]
    if c.mode == "slow":
        acts += slow_acts(c)
    if c.mode == "fail":
        acts.append(c.say("Applying the fix to billing/proration.py."))
        return Script(acts, fail="Engine error: the session exceeded its max turns (40)")
    source = c.read(target)
    acts += [
        c.edit(target, "def ", "def ",
               source.rstrip("\n") + f"\n# reviewed for {c.feature} (attempt {n})\n"),
        c.say("Regression test added and the fix applied." if not broken else
              f"Adjusted rounding; the regression test still expects {expected}."),
        c.cost(0.06, 0.3),
    ]  # fmt: skip
    return Script(acts, final_text="Fix applied")


def bug_test(c: Ctx) -> Script:
    return Script(
        [
            c.bash(TEST_COMMAND, "Ran 6 tests in 0.003s\n\nOK"),
            c.read_file(f"{c.dir}/assessment.md"),
            c.say("Verified: the regression test passes and nothing else broke."),
            c.cost(0.02, 0.1),
        ],
        final_text="Verified",
    )


HANDLERS = {
    "compose-constitution": constitution,
    "compose-specify": specify,
    "compose-clarify": clarify,
    "compose-plan": plan,
    "compose-find-skills": find_skills,
    "compose-checklist": checklist,
    "compose-tasks": tasks,
    "compose-analyze": analyze,
    "compose-implement": implement,
    "compose-converge": converge,
    "compose-bug-assess": assess,
    "compose-bug-fix": bug_fix,
    "compose-bug-test": bug_test,
}


def registry() -> EngineRegistry:
    steps = Steps()
    return EngineRegistry({n: FakeEngine(steps, name=n) for n in ("fake", "claude", "copilot")})


# ------------------------------------------------------------------------ demo repos

CONSTITUTION = """\
# Billing Engine Constitution

## Core Principles

### I. Money is integer minor units
Never use floats for money. Every amount is an integer number of cents plus a currency.

### II. Idempotent by default
Every external event (webhook, retry, import) is handled exactly once, keyed by its id.

### III. Tests first for money paths
Proration, tax and refunds change only with a failing test first.

### IV. Auditable
Every change to an invoice is written to the audit log.

**Version**: 1.2.0 | **Ratified**: 2026-03-02
"""

BILLING_FILES: list[tuple[str, dict[str, str]]] = [
    (
        "Initial billing engine: money and invoices",
        {
            ".gitignore": "__pycache__/\n*.pyc\n.venv/\n",
            "README.md": textwrap.dedent("""\
                # billing-engine-v2

                The subscription billing engine: invoices, proration, tax and refunds for
                every plan we sell. Amounts are integer cents.

                ## Run the tests

                    python3 -m unittest discover -q

                ## Layout

                - `billing/money.py`: the Money value type
                - `billing/invoice.py`: invoices and line items
                - `billing/proration.py`: mid-cycle plan changes
                - `billing/tax.py`: VAT and sales tax
                - `billing/webhooks.py`: payment provider events
                """),
            "pyproject.toml": textwrap.dedent("""\
                [project]
                name = "billing-engine"
                version = "2.4.0"
                requires-python = ">=3.11"
                """),
            "billing/__init__.py": '"""The billing engine."""\n',
            "billing/money.py": textwrap.dedent('''\
                """Money as integer minor units."""

                from __future__ import annotations

                from dataclasses import dataclass


                @dataclass(frozen=True)
                class Money:
                    cents: int
                    currency: str = "EUR"

                    def __add__(self, other: Money) -> Money:
                        if other.currency != self.currency:
                            raise ValueError("currency mismatch")
                        return Money(self.cents + other.cents, self.currency)
                '''),
            "billing/invoice.py": textwrap.dedent('''\
                """Invoices and their line items."""

                from __future__ import annotations

                from dataclasses import dataclass, field

                from billing.money import Money


                @dataclass
                class Line:
                    description: str
                    amount: Money


                @dataclass
                class Invoice:
                    number: str
                    currency: str = "EUR"
                    lines: list[Line] = field(default_factory=list)
                    final: bool = False

                    def add(self, description: str, cents: int) -> None:
                        if self.final:
                            raise ValueError("invoice is final")
                        self.lines.append(Line(description, Money(cents, self.currency)))

                    def total(self) -> Money:
                        total = Money(0, self.currency)
                        for line in self.lines:
                            total = total + line.amount
                        return total


                def finalise(invoice: Invoice) -> Invoice:
                    invoice.final = True
                    return invoice
                '''),
            "tests/__init__.py": "",
            "tests/test_invoice.py": textwrap.dedent("""\
                import unittest

                from billing.invoice import Invoice, finalise
                from billing.money import Money


                class InvoiceTest(unittest.TestCase):
                    def test_total(self) -> None:
                        inv = Invoice("INV-1")
                        inv.add("Pro plan", 4900)
                        inv.add("Seats x3", 3000)
                        self.assertEqual(inv.total(), Money(7900))

                    def test_final_is_frozen(self) -> None:
                        inv = finalise(Invoice("INV-2"))
                        with self.assertRaises(ValueError):
                            inv.add("late", 1)
                """),
        },
    ),
    (
        "Proration for mid-cycle upgrades",
        {
            "billing/proration.py": textwrap.dedent('''\
                """Prorating a charge over part of a billing period."""

                from __future__ import annotations


                def prorate_cents(amount: int, *, days_used: int, days_in_period: int) -> int:
                    """The share of ``amount`` for ``days_used`` days, rounded half-even."""
                    if days_in_period <= 0:
                        raise ValueError("days_in_period must be positive")
                    return round(amount * days_used / days_in_period)
                '''),
            "tests/test_proration.py": textwrap.dedent("""\
                import unittest

                from billing.proration import prorate_cents


                class ProrationTest(unittest.TestCase):
                    def test_half(self) -> None:
                        self.assertEqual(prorate_cents(3000, days_used=15, days_in_period=30), 1500)

                    def test_rejects_empty_period(self) -> None:
                        with self.assertRaises(ValueError):
                            prorate_cents(100, days_used=1, days_in_period=0)
                """),
        },
    ),
    (
        "Tax: EU VAT and US sales tax rates",
        {
            "billing/tax.py": textwrap.dedent('''\
                """Tax on invoice totals."""

                from __future__ import annotations

                VAT = {"PT": 23, "DE": 19, "FR": 20, "ES": 21}


                def vat_cents(net_cents: int, country: str) -> int:
                    rate = VAT.get(country, 0)
                    return round(net_cents * rate / 100)
                '''),
        },
    ),
    (
        "Webhooks: payment provider events, constitution",
        {
            "billing/webhooks.py": textwrap.dedent('''\
                """Payment provider webhooks, handled once per event id."""

                from __future__ import annotations

                _seen: set[str] = set()


                def handle(event: dict) -> bool:
                    """Process ``event``; False when it was already handled."""
                    if event["id"] in _seen:
                        return False
                    _seen.add(event["id"])
                    return True
                '''),
            ".compose/memory/constitution.md": CONSTITUTION,
        },
    ),
]

PAYMENTS_FILES: list[tuple[str, dict[str, str]]] = [
    (
        "Payments API skeleton",
        {
            ".gitignore": "__pycache__/\n",
            "README.md": "# payments-api\n\nCard and SEPA payments for the billing engine.\n",
            "payments/__init__.py": "",
            "payments/api.py": textwrap.dedent('''\
                """The payments API."""


                def charge(amount_cents: int, method: str) -> dict:
                    if amount_cents <= 0:
                        raise ValueError("amount must be positive")
                    return {"status": "succeeded", "amount": amount_cents, "method": method}
                '''),
            "tests/__init__.py": "",
            "tests/test_api.py": textwrap.dedent("""\
                import unittest

                from payments.api import charge


                class ChargeTest(unittest.TestCase):
                    def test_charge(self) -> None:
                        self.assertEqual(charge(500, "card")["status"], "succeeded")
                """),
        },
    ),
    (
        "SEPA direct debit method",
        {".compose/memory/constitution.md": CONSTITUTION.replace("Billing Engine", "Payments")},
    ),
]


def _git(root: Path, *args: str, when: str | None = None) -> None:
    env = {**os.environ}
    if when:
        env["GIT_AUTHOR_DATE"] = env["GIT_COMMITTER_DATE"] = when
    subprocess.run(["git", *args], cwd=root, check=True, capture_output=True, env=env)


def make_repo(root: Path, commits: list[tuple[str, dict[str, str]]]) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    _git(root, "init", "-q", "-b", "main")
    _git(root, "config", "user.name", "Demo Developer")
    _git(root, "config", "user.email", "dev@example.com")
    base = time.time() - 30 * 86400
    for i, (message, files) in enumerate(commits):
        for rel, content in files.items():
            path = root / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content)
        _git(root, "add", "-A")
        _git(root, "commit", "-q", "-m", message, when=f"@{int(base + i * 5 * 86400)} +0000")
    return root


def write_config(home: Path) -> None:
    import yaml

    config = {
        "defaults": {"engine": "fake"},
        "server": {"name": "compose demo", "cors_origins": CORS},
        "notifications": {"enabled": False},
    }
    (home / "config.yml").write_text(yaml.safe_dump(config, sort_keys=False))


# ---------------------------------------------------------------------------- seeding

SEED_BILLING: list[dict[str, Any]] = [
    # target: completed
    {
        "type": "feature",
        "title": "Prorate plan upgrades mid-cycle",
        "priority": "P1",
        "engine": "claude",
        "target": "completed",
        "spec": "When a customer upgrades their plan mid-cycle, charge the prorated difference "
        "on the next invoice and credit the unused part of the old plan.",
    },
    {
        "type": "bug",
        "title": "Invoice PDF shows the wrong VAT total for EU customers",
        "priority": "P0",
        "target": "completed",
        "spec": "For customers in DE the PDF shows 23% VAT (the PT rate) while the ledger "
        "charges 19%. The PDF must use the customer's country rate.",
    },
    {
        "type": "feature",
        "title": "Webhook signature verification (HMAC-SHA256)",
        "priority": "P2",
        "engine": "copilot",
        "target": "completed",
        "spec": "Verify the Stripe-Signature header on every payment webhook with HMAC-SHA256 "
        "and the endpoint secret; reject events older than 5 minutes.",
    },
    # target: started (slow)
    {
        "type": "feature",
        "title": "Usage-based billing for API calls",
        "priority": "P1",
        "target": "slow",
        "spec": "Meter API calls per customer per day and bill them in tiers (first 10k free, "
        "then 0.2 cents per call) on the monthly invoice. [demo:slow]",
    },
    {
        "type": "bug",
        "title": "Duplicate refund when the Stripe webhook is retried",
        "priority": "P0",
        "engine": "copilot",
        "target": "slow",
        "spec": "A charge.refunded webhook retried by Stripe creates a second credit note. "
        "Refunds must be idempotent by event id. [demo:slow]",
    },
    # target: needs_attention at the gate
    {
        "type": "feature",
        "title": "Multi-currency invoices",
        "priority": "P1",
        "target": "gate",
        "spec": "Invoice customers in their own currency (EUR, USD, GBP) using the daily ECB "
        "rate at invoice finalisation, and show the rate on the invoice. [demo:gate]",
    },
    {
        "type": "feature",
        "title": "Tax exemption certificates for B2B customers",
        "priority": "P2",
        "target": "gate",
        "spec": "Business customers can upload a VAT exemption certificate; once approved, "
        "invoices apply the reverse-charge rule. [demo:gate]",
    },
    # target: needs_attention after an engine failure
    {
        "type": "feature",
        "title": "Dunning emails for failed payments",
        "priority": "P1",
        "target": "fail",
        "spec": "After a failed renewal payment, email the customer on day 1, 3 and 7, then "
        "suspend the subscription on day 10. [demo:fail]",
    },
    {
        "type": "bug",
        "title": "Credit notes not applied to the next invoice",
        "priority": "P2",
        "target": "fail",
        "spec": "An open credit note is ignored when the next invoice is finalised; its "
        "balance should reduce the invoice total. [demo:fail]",
    },
    # target: stopped
    {
        "type": "feature",
        "title": "Annual plan discounts",
        "priority": "P2",
        "target": "pause",
        "spec": "Offer 2 months free on annual plans; show the saving at checkout and on the "
        "invoice as a separate discount line.",
    },
    {
        "type": "feature",
        "title": "Legacy XML invoice export",
        "priority": "P2",
        "engine": "copilot",
        "target": "abort",
        "abort_reason": "Superseded: finance moved to the PDF and CSV exports, no customer "
        "still uses XML.",
        "spec": "Export finalised invoices as UBL 2.1 XML for the two customers whose ERP "
        "still imports XML.",
    },
    # target: buggy
    {
        "type": "feature",
        "title": "Partial refunds on line items",
        "priority": "P1",
        "target": "buggy",
        "spec": "Support refunding single line items or a part of one, issue a credit note "
        "and keep the audit trail. [demo:unconverged]",
    },
    {
        "type": "bug",
        "title": "Proration rounds down by one cent on 3-day periods",
        "priority": "P0",
        "target": "buggy",
        "spec": "Cancelling after 1 day of a 3-day trial period credits 333 cents instead of "
        "334; finance expects rounding in the customer's favour. [demo:unconverged]",
    },
    # target: pending (manual)
    {
        "type": "feature",
        "title": "Invoice numbering per legal entity",
        "priority": "P2",
        "target": "pending",
        "spec": "Each legal entity (PT, DE, US) gets its own gapless invoice number sequence "
        "with its own prefix, as local tax law requires.",
    },
    {
        "type": "bug",
        "title": "Timezone drift in billing period end dates",
        "priority": "P1",
        "target": "pending",
        "spec": "Billing periods for customers in America/Los_Angeles end one day early "
        "because period ends are computed in UTC.",
    },
]

SEED_AUTO: list[dict[str, Any]] = [
    {
        "type": "feature",
        "title": "Coupon stacking rules",
        "priority": "P2",
        "start_mode": "auto",
        "target": "pending",
        "spec": "Allow at most one percentage coupon plus one fixed-amount coupon per invoice; "
        "apply percentage first.",
    },
    {
        "type": "bug",
        "title": "Webhook retries ignore the Retry-After header",
        "priority": "P1",
        "start_mode": "auto",
        "target": "pending",
        "spec": "Our outgoing webhooks retry immediately on a 429 instead of honouring "
        "Retry-After, so partners rate-limit us further.",
    },
]

SEED_PAYMENTS: list[dict[str, Any]] = [
    {
        "type": "feature",
        "title": "SEPA mandate management",
        "priority": "P1",
        "target": "completed",
        "spec": "Store, list and revoke SEPA direct debit mandates per customer.",
    },
    {
        "type": "bug",
        "title": "3-D Secure challenge times out on Safari",
        "priority": "P0",
        "target": "gate",
        "spec": "The 3DS iframe never posts back on Safari 18, so the charge stays pending. "
        "[demo:gate]",
    },
    {
        "type": "feature",
        "title": "Apple Pay on the checkout page",
        "priority": "P2",
        "target": "pending",
        "spec": "Offer Apple Pay where the browser supports it.",
    },
]

GATE_NOTES = {
    "clarify-gate": "Clarifications match what finance asked for.",
    "review-assessment": "Root cause makes sense; go ahead.",
}


class Seeder:
    def __init__(self, base: str) -> None:
        self.base = base
        self.http = httpx.Client(base_url=base, timeout=30)
        self.rows: list[tuple[str, str, str, str, str]] = []
        self.lock = threading.Lock()

    def call(self, method: str, path: str, **kw: Any) -> Any:
        r = self.http.request(method, path, **kw)
        if r.status_code >= 400:
            raise RuntimeError(f"{method} {path} -> {r.status_code}: {r.text}")
        return r.json() if r.content else None

    def wait_up(self) -> None:
        for _ in range(200):
            try:
                if self.http.get("/health").status_code == 200:
                    return
            except httpx.HTTPError:
                pass
            time.sleep(0.05)
        raise RuntimeError("server didn't come up")

    def setup(self, repos: dict[str, Path]) -> None:
        for name, path in repos.items():
            self.call("POST", "/repos", json={"path": str(path), "name": name})
            self.call("PUT", f"/repos/{name}/settings",
                      json={"test_command": TEST_COMMAND, "default_engine": "claude"})  # fmt: skip
        for email, role in (("ana.silva@example.com", "tech_lead"),
                            ("rui.costa@example.com", "member")):  # fmt: skip
            self.call("PUT", f"/repos/{BILLING}/members", json={"email": email, "role": role})
        self.call("PUT", f"/repos/{PAYMENTS}/members",
                  json={"email": "ana.silva@example.com", "role": "superuser"})  # fmt: skip

    def item(self, repo: str, key: str) -> dict[str, Any]:
        found: dict[str, Any] = self.call("GET", f"/repos/{repo}/work-items/{key}")
        return found

    def create(self, repo: str, spec: dict[str, Any]) -> str:
        """Create one item (started unless its target is pending); its key."""
        body = {k: v for k, v in spec.items() if k not in ("target", "abort_reason")}
        body["start"] = spec["target"] != "pending"
        made = self.call("POST", f"/repos/{repo}/work-items", json=body)
        if made.get("start_error"):
            raise RuntimeError(f"{made['key']}: {made['start_error']}")
        return str(made["key"])

    def drive(self, repo: str, key: str, spec: dict[str, Any]) -> None:
        """Take one item to its target state and record where it ended."""
        try:
            got = self._to_target(repo, key, spec)
        except Exception as exc:  # report, keep seeding the rest
            got = f"ERROR {exc}"
        with self.lock:
            self.rows.append((repo, key, spec["type"], spec["title"], got))

    def _to_target(self, repo: str, key: str, spec: dict[str, Any]) -> str:
        target = spec["target"]
        path = f"/repos/{repo}/work-items/{key}"
        if target == "pending":
            return str(self.item(repo, key)["status"])
        if target == "pause":
            self.call("POST", f"{path}/pause")
        if target == "abort":
            time.sleep(1.5)
            self.call("POST", f"{path}/abort", json={"reason": spec["abort_reason"]})
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            item = self.item(repo, key)
            status, waiting = item["status"], item["waiting_for"]
            if waiting and waiting["kind"] == "gate" and target != "gate":
                note = GATE_NOTES.get(waiting["step_id"], "Looks good.")
                self.call("POST", f"{path}/gate", json={"choice": "approve", "note": note})
                continue
            if target == "gate" and status == "needs_attention" and waiting:
                return f"{status} at {waiting['step_id']}"
            if target == "slow" and status == "started" and item["current_step"] in (
                "implement", "fix-loop", "fix",
            ):  # fmt: skip
                return f"{status} at {item['current_step']}"
            if target in ("pause", "abort") and status == "stopped":
                return f"{status}: {item['reason']}"
            if target == "fail" and status == "needs_attention" and not waiting:
                return f"{status}: engine failure"
            if target in ("completed", "buggy") and status in ("completed", "buggy"):
                return str(status)
            time.sleep(0.25)
        return f"timeout ({self.item(repo, key)['status']})"

    def run(self, repos: dict[str, Path], *, items: bool = True) -> None:
        started = time.monotonic()
        self.wait_up()
        self.setup(repos)
        if not items:
            print(f"Repos registered, no work items (--no-seed). Ready: {self.base}", flush=True)
            return
        jobs = [(BILLING, s) for s in SEED_BILLING] + [(PAYMENTS, s) for s in SEED_PAYMENTS]
        threads = []
        for repo, spec in jobs:  # created in order, so keys follow the lists
            key = self.create(repo, spec)
            threads.append(threading.Thread(target=self.drive, args=(repo, key, spec), daemon=True))
            threads[-1].start()
        for t in threads:
            t.join()
        # auto items last, once the slow runs fill every slot, so they stay pending
        self.call("PUT", "/server/settings", json={"capacity": 2})
        for spec in SEED_AUTO:
            self.drive(BILLING, self.create(BILLING, spec), spec)
        imported = self.call(
            "POST", f"/repos/{BILLING}/work-items/import",
            json={"provider": "jira", "source_keys": ["ENG-102", "ENG-105"]},
        )  # fmt: skip
        for item in imported if isinstance(imported, list) else imported.get("items", []):
            self.rows.append((BILLING, item["key"], item["type"], item["title"], "pending (jira)"))
        self.summary(time.monotonic() - started)

    def summary(self, seconds: float) -> None:
        print(f"\nSeeded in {seconds:.1f}s:\n")
        print(f"  {'repo':<18} {'key':<6} {'type':<8} {'state':<42} title")
        for repo, key, type_, title, got in sorted(self.rows, key=lambda r: int(r[1][3:])):
            print(f"  {repo:<18} {key:<6} {type_:<8} {got[:42]:<42} {title[:50]}")
        counts = self.call("GET", "/dashboard")["counts"]
        print("\n  dashboard: " + ", ".join(f"{s} {c['total']}" for s, c in counts.items()))
        print(f"\n  Ready: {self.base}\n", flush=True)


def seed_safely(base: str, repos: dict[str, Path], items: bool) -> None:
    try:
        Seeder(base).run(repos, items=items)
    except Exception as exc:  # the server keeps running
        print(f"seeding failed: {exc}", file=sys.stderr, flush=True)


# ------------------------------------------------------------------------------- main


def main() -> None:
    global IDLE
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--home", type=Path, help="COMPOSE_HOME to use (default: a temp dir)")
    parser.add_argument("--no-seed", action="store_true", help="serve the repos without items")
    parser.add_argument("--idle", action="store_true", help="slow (started) items never finish")
    parser.add_argument("--log-level", default="warning")
    args = parser.parse_args()
    IDLE = args.idle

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

    app = create_app(home, engines=registry())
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
