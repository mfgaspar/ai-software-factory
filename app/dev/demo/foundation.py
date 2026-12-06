"""The fake engine's scripts for the foundation phase: the brainstorming chat, the consolidation
draft and apply, and consolidation-validate."""

from __future__ import annotations

import hashlib
import re
import textwrap
import threading
import time
from pathlib import Path
from typing import Any

import yaml

from compose.engines.fake import Act, Script
from demo.base import Ctx

# ------------------------------------------------------------------- foundation skills
#
# The New Project wizard: brainstorming (one engine turn per person message), then
# consolidation (draft, the questions, apply) and consolidation-validate. Steered by the skill and
# its args (`consolidation ... draft` / `consolidation apply`), by the workflow (a brainstorming's
# person turns are prompts) and by what is on disk in the consolidation worktree, never by the
# prompt's wording, except that a message saying "approve" approves the design summary.

APPROVES = re.compile(r"\bapprove[sd]?\b", re.I)
NEGATED = re.compile(r"\b(not|don't|do not|won't|can't)\b", re.I)
APPROACHES = (  # name, shape, why it would be chosen
    ("a single web application", "one deployable, server-rendered pages, one database",
     "the smallest thing that meets G-1 and G-3"),
    ("an API with a separate single-page front end", "two deployables, a typed REST API",
     "the API can serve other clients later, at the cost of a second deployable"),
    ("an extension of the existing system", "new modules inside the current codebase",
     "it reuses what already runs, at the cost of the old system's constraints"),
)  # fmt: skip


def _blob(text: str) -> str:
    data = text.encode()
    return hashlib.sha1(b"blob %d\0" % len(data) + data, usedforsecurity=False).hexdigest()


def body_hash(text: str) -> str:
    """The manifest's hash_command: the git blob hash of everything after the front matter."""
    lines, seen = text.splitlines(keepends=True), 0
    for i, line in enumerate(lines):
        if line.rstrip("\n") == "---":
            seen += 1
            if seen == 2:
                return _blob("".join(lines[i + 1 :]))
    return _blob("")


def _project(c: Ctx) -> str:
    return c.env.get("COMPOSE_REPO") or "the project"


class Talk:
    """What a brainstorming session has heard so far (per run), to play it back in the summary."""

    def __init__(self) -> None:
        self.said: dict[str, list[str]] = {}

    def heard(self, run_id: str, text: str | None = None, *, reset: bool = False) -> list[str]:
        with STEPS_LOCK:
            said = self.said.setdefault(run_id, [])
            if reset:
                said.clear()
            if text:
                said.append(text)
            return list(said)


TALK = Talk()
STEPS_LOCK = threading.Lock()


def _approach(text: str) -> int:
    lowered = text.lower()
    for i, word in enumerate(("1", "2", "3")):
        if re.search(rf"\b{word}\b", lowered):
            return i
    if "spa" in lowered or "api" in lowered or "separate" in lowered:
        return 1
    if "extend" in lowered or "existing" in lowered:
        return 2
    return 0


def _clip(text: str, n: int = 160) -> str:
    text = " ".join(text.split())
    return text if len(text) <= n else text[: n - 1].rstrip() + "…"


def design_summary(project: str, said: list[str]) -> str:
    idea = _clip(said[0] if said else f"A new application for {project}.", 400)
    users = _clip(said[1] if len(said) > 1 else "Operations staff and their customers.")
    pick = _approach(said[2] if len(said) > 2 else "")
    name, shape, why = APPROACHES[pick]
    return textwrap.dedent(f"""\
        ---
        status: draft
        revision: 1
        approved_by: null
        approved_at: null
        ---
        # {project}: design summary

        ## Intent
        {idea}

        Who it is for, in the person's words: {users}

        ## Goals
        - **G-1** The people named above do their main task in the application, without the
          spreadsheets and email they use today.
        - **G-2** Every change a person makes is recorded with who made it and when.
        - **G-3** A new team member can run the project locally in under 15 minutes.
        ## Non-goals
        - **N-1** No native mobile apps in the first release; the web UI works on a phone.
        - **N-2** No migration of historical data older than two years.
        ## Anti-goals
        - **A-1** Reimplementing what an existing service already does well (identity,
          payments, email delivery).
        ## Constraints
        - **C-1** Built on the stack the team already runs in production.
        - **C-2** Personal data stays in the EU and is handled under GDPR.
        ## Approaches
        Three approaches were laid out: a single web application, an API with a separate
        single-page front end, and an extension of the existing system.
        - **D-1** Chose {name} ({shape}): {why}.
        ## Open for consolidation
        - **O-1** Where the application is deployed, and who operates it.
        - **O-2** The measurable target that tells us G-1 is met.
        """)


def _set_status(text: str, status: str) -> str:
    return re.sub(r"^status: \w+$", f"status: {status}", text, count=1, flags=re.M)


def _add_item(text: str, message: str) -> tuple[str, str]:
    """Add the person's change as the next free constraint; the new text and its id."""
    used = [int(n) for n in re.findall(r"^\s*-\s+\*\*C-(\d+)\*\*", text, re.M)]
    item = f"C-{max(used, default=0) + 1}"
    line = f"- **{item}** {_clip(message, 200)}\n"
    marker = "## Approaches"
    updated = text.replace(marker, line + marker, 1) if marker in text else text + line
    return updated, item


def brainstorming(c: Ctx, first: bool) -> Script:
    """One brainstorming turn: turn 1 runs the skill; every later turn is a person's message
    (or compose's fix request). Two questions, then the summary and a request to approve."""
    from compose.consolidation import design

    rel = str(design.working_path(c.cwd).relative_to(c.cwd))
    revising = rel == design.NEXT_FILE
    project = _project(c)
    if first:
        opening = (c.task.args or "").strip()
        TALK.heard(c.run_id, opening or None, reset=True)
        acts = [*c.think("Reading the repo and the sources before asking anything."),
                c.bash("git ls-files | head -20", "\n".join(
                    sorted(p.relative_to(c.cwd).as_posix() for p in c.cwd.rglob("*")
                           if p.is_file() and ".git" not in p.parts)[:20]) or "(empty)"),
                c.read_file("README.md"), c.cost(0.02, 0.08)]  # fmt: skip
        if revising:
            summary = design.load(c.cwd / design.DESIGN_FILE)
            n = summary.revision if summary else 1
            acts.insert(2, c.read_file(design.DESIGN_FILE))
            reply = (f"I've read the approved design summary (revision {n}). What would you "
                     "like to change? I'll keep every ID and add new items after the last "
                     "one.")  # fmt: skip
            path = c.cwd / rel
            if opening and path.exists():
                updated, item = _add_item(_set_status(path.read_text(), "draft"), opening)
                acts.insert(3, c.edit(rel, "## Approaches", f"- **{item}** …", updated))
                reply = (f"I've read the approved design summary (revision {n}) and added your "
                         f"change as **{item}** in `{rel}`; no other item changed. Anything "
                         "else? When it reads right, reply **I approve the design "
                         "summary.**")  # fmt: skip
        elif opening:
            reply = (f"Thanks, I've read the repo. Playing it back: *{_clip(opening, 120)}*\n\n"
                     "First question: **who will use this day to day, and what do they do "
                     "today instead?** (Roles are enough, e.g. \"finance clerks, who keep a "
                     "spreadsheet\".)")  # fmt: skip
        else:
            reply = ("I've read the repo. **What are you building, and what problem does it "
                     "solve?** A sentence or two is plenty.")  # fmt: skip
        return Script(acts, final_text=reply)

    text = c.task.text
    path = c.cwd / rel
    current = path.read_text() if path.exists() else ""
    if text.startswith("Fix only the format"):
        fixed = current or design_summary(project, TALK.heard(c.run_id))
        return Script([c.read_file(rel), c.write(rel, fixed), c.cost(0.01, 0.03)],
                      final_text="Fixed the format; the items are unchanged.")  # fmt: skip

    said = TALK.heard(c.run_id, text)
    if APPROVES.search(text) and not NEGATED.search(text):
        acts = [] if current else [c.write(rel, design_summary(project, said))]
        current = current or design_summary(project, said)
        acts += [
            c.edit(rel, "status: draft", "status: approved", _set_status(current, "approved")),
            c.cost(0.01, 0.04),
        ]
        return Script(acts, final_text=(
            "Thank you, the design summary is approved. compose records the approval and "
            "commits it on the consolidation branch. Next, **Start Fidelity Consolidation**: it "
            "reads "
            "the summary first and accounts for every item in it."))  # fmt: skip

    if revising or (current and len(said) > 3):
        base = current or (c.cwd / design.DESIGN_FILE).read_text()
        updated, item = _add_item(_set_status(base, "draft"), text)
        return Script(
            [c.read_file(rel), c.edit(rel, "## Approaches", f"- **{item}** …", updated),
             c.cost(0.02, 0.06)],
            final_text=f"Added that as **{item}** in `{rel}`; no other item changed. Anything "
            "else? When it reads right, reply **I approve the design summary.**",
        )  # fmt: skip

    if len(said) == 1 and not current:
        return Script(
            [*c.think("Playing back what I've heard."), c.cost(0.02, 0.05)],
            final_text=f"Thanks: *{_clip(text, 120)}*\n\nNext: **who will use this day to "
            "day, and what do they do today instead?**",
        )
    if len(said) == 2 and not current:
        options = "\n".join(
            f"{i + 1}. **{name[0].upper() + name[1:]}**: {shape}." for i, (name, shape, _) in
            enumerate(APPROACHES)
        )  # fmt: skip
        return Script(
            [*c.think("Weighing approaches against what I've heard."), c.cost(0.02, 0.06)],
            final_text=f"Got it: *{_clip(text, 100)}*\n\nThree ways to build it:\n\n{options}"
            "\n\nI recommend **1**: it is the smallest thing that works and the easiest to "
            "run locally. **Which one, and is there a hard constraint (stack, hosting, "
            "deadline) I should know?**",
        )

    body = design_summary(project, said)
    return Script(
        [
            *c.think("Writing the design summary and having a fresh reader check it."),
            c.write(rel, body),
            c.tool("Task", {"description": "Fresh-reader check of the design summary"},
                   "No item needs a guess from a consolidation author. O-1 and O-2 are left open "
                   "on purpose."),
            c.cost(0.05, 0.15),
        ],
        final_text=f"I've written the design summary in `{rel}`: 3 goals, 2 non-goals, 1 "
        "anti-goal, 2 constraints, 1 decision and 2 points left open for consolidation. Please "
        "read "
        "it, then reply **I approve the design summary.**, or tell me what to change.",
    )  # fmt: skip


# What the consolidation documents say; any section not listed gets a line tied to the summary.
SECTIONS: dict[str, str] = {
    "goal/problem.md#Problem": "{intent}",
    "goal/problem.md#Why This Matters": "Today the work runs on spreadsheets and email: "
    "changes are lost, nobody can say who changed what, and onboarding takes days.",
    "goal/problem.md#Scope": "In scope: the main task of the people in "
    "goal/stakeholders.md, with an audit trail. Out of scope: native mobile apps (N-1) and "
    "data older than two years (N-2).",
    "goal/problem.md#Success Criteria": "- **SC-1** {success}\n- **SC-2** A new team member "
    "runs the project locally in under 15 minutes (G-3).",
    "goal/stakeholders.md#Stakeholders": "- **Primary users**: {users}\n- **Engineering**: "
    "builds and runs it.\n- **Compliance**: reviews how personal data is handled.",
    "goal/requirements.md#Non-functional requirements": "- **NFR-001** Pages respond in "
    "under 500 ms at p95.\n- **NFR-002** Every change is written to the audit log (G-2).",
    "goal/requirements.md#Constraints": "- **CON-001** The production stack the team runs "
    "today (C-1).\n- **CON-002** Personal data stays in the EU, under GDPR (C-2).",
    "goal/requirements.md#Standards": "- **STD-001** Every change ships with tests; CI must "
    "pass before a merge.",
    "goal/open-questions.md#Questions": "No open question blocks work. O-1 and O-2 of the "
    "design summary were answered in the consolidation questions.",
    "solution/solution.md#Approach": "{decision}",
    "solution/solution.md#Alternatives considered": "An API with a separate front end, and "
    "extending the existing system; set aside in the brainstorming (D-1).",
    "solution/architecture.md#Deployment": "{deployment}",
    "decisions/index.md#Decisions": "| ADR | Title | Status |\n|---|---|---|\n"
    "| [ADR-001](ADR-001-application-shape.md) | The shape of the application | accepted |",
}


def _section(doc: str, section: str, facts: dict[str, str]) -> str:
    text = SECTIONS.get(f"{doc}#{section}")
    if text is None:
        return (f"{section} for {facts['project']}: follows the approach in "
                "solution/solution.md and the constraints in goal/requirements.md.")  # fmt: skip
    return text.format(**facts)


def consolidation_document(
    path: str, spec: dict[str, Any], facts: dict[str, str], status: str
) -> str:
    title = Path(path).stem.replace("-", " ").capitalize()
    sections = spec.get("required_sections") or []
    if sections:
        body = "".join(f"\n## {s}\n\n{_section(path, s, facts)}\n" for s in sections)
    else:
        body = f"\n{facts['intent']}\n\n{facts['decision']}\n"
    body = f"\n# {title}\n{body}"
    front: dict[str, Any] = {
        "status": status,
        "reason": "",
        "depends_on": list(spec.get("depends_on") or []),
        "reviewed": {"hash": "", "deps": {}},
        "sources": [".consolidation/design-summary.md"] if facts["has_design"] else [],
        "approvals": [],
    }
    text = "---\n" + yaml.safe_dump(front, sort_keys=False) + "---\n" + body
    if status == "complete":
        front["reviewed"]["hash"] = body_hash(text)
        text = "---\n" + yaml.safe_dump(front, sort_keys=False) + "---\n" + body
    return text


ADR = """\
---
status: accepted
date: "{date}"
depends_on: [solution/solution.md]
superseded_by: ""
reviewed:
  hash: ""
  deps: {{}}
approvals: []
---

# ADR-001: The shape of the application

## Context

The brainstorming laid out three approaches for {project}.

## Criteria

Smallest thing that meets the goals; easy to run locally.

## Options

A single web application; an API with a separate front end; an extension of the existing
system.

## Decision

{decision}

## Consequences

One deployable to build, test and release. A later public API is a new decision.
"""

ASKED = {  # the areas the draft asks about, with their question and what fills them
    "solution/architecture.md#deployment-target": "Q-001",
    "goal/problem.md#success-criteria": "Q-002",
}
QUESTIONS = [
    {
        "id": "Q-001",
        "round": 1,
        "kind": "gap",
        "document": "solution/architecture.md",
        "area": "solution/architecture.md#deployment-target",
        "question": "Where will the application run, and who operates it?",
        "details": [
            "Nothing in the repo or the design summary names a deployment target (O-1).",
            "It decides the deployment section, the setup guide and the delivery rules.",
        ],
        "options": [
            "AWS (ECS Fargate), run by the platform team",
            "Azure App Service, run by the platform team",
            "On-premises Kubernetes, run by our own team",
        ],
        "recommended": "AWS (ECS Fargate), run by the platform team",
        "free_text": True,
        "approver": None,
        "answer": None,
        "answered_by": None,
        "answered_at": None,
    },
    {
        "id": "Q-002",
        "round": 1,
        "kind": "gap",
        "document": "goal/problem.md",
        "area": "goal/problem.md#success-criteria",
        "question": "What measurable target tells you the problem is solved?",
        "details": [
            "The design summary leaves it open (O-2). A criterion needs a number or a "
            'pass/fail check, e.g. "90% of requests handled without email within 3 months".',
        ],
        "options": [],
        "recommended": None,
        "free_text": True,
        "approver": None,
        "answer": None,
        "answered_by": None,
        "answered_at": None,
    },
    {
        "id": "Q-003",
        "round": 1,
        "kind": "approval",
        "document": "goal/problem.md",
        "area": None,
        "question": "Do you approve the problem statement (goal/problem.md) once your "
        "answers are applied?",
        "details": ["Approvals never hold the run; validation fails until it is approved."],
        "options": ["approve", "reject"],
        "recommended": "approve",
        "free_text": False,
        "approver": "local",
        "answer": None,
        "answered_by": None,
        "answered_at": None,
    },
]
QUESTIONS_HEADER = (
    "# Fidelity Consolidation questions: raised by its skills, answered with"
    " `compose consolidation answer`.\n"
)


class Foundation:
    """The consolidation worktree as the fake consolidation skills see it."""

    def __init__(self, c: Ctx) -> None:
        from compose.consolidation import coverage, design
        from compose.consolidation import manifest as manifests

        self.c = c
        self.consolidation = c.cwd / ".consolidation"
        self.consolidation.mkdir(exist_ok=True)
        found = coverage.effective(self.consolidation)
        self.areas = found.areas
        self.documents = found.documents
        shipped, _ = manifests.load(self.consolidation, ValueError)
        self.specs: dict[str, Any] = shipped.get("documents") or {}
        self.summary = design.load(c.cwd / design.DESIGN_FILE)
        self.recorded = design.is_recorded(c.cwd / design.DESIGN_FILE)
        self.questions = self._load_questions()

    def _load_questions(self) -> list[dict[str, Any]]:
        path = self.consolidation / "questions.yml"
        if not path.is_file():
            return []
        data = yaml.safe_load(path.read_text()) or {}
        return list(data.get("questions") or [])

    def answer(self, qid: str) -> str | None:
        for q in self.questions:
            if q.get("id") == qid:
                return q.get("answer")
        return None

    def facts(self) -> dict[str, str]:
        intent = "A new application that replaces spreadsheets and email for the team."
        users = "the people who do the work today"
        decision = "A single web application: one deployable, server-rendered pages."
        if self.summary is not None:
            text = (self.c.cwd / ".consolidation/design-summary.md").read_text()
            found = re.search(r"## Intent\n(.+?)\n\n", text, re.S)
            intent = " ".join(found.group(1).split()) if found else intent
            who = re.search(r"in the person's words: (.+)", text)
            users = who.group(1).strip() if who else users
            d1 = next((i.text for i in self.summary.items if i.id == "D-1"), None)
            decision = re.sub(r"^Chose ", "", d1 or decision).rstrip(".") + " (D-1)."
            decision = decision[0].upper() + decision[1:]
        where = self.answer("Q-001")
        target = self.answer("Q-002")
        return {
            "project": _project(self.c),
            "intent": intent,
            "users": users,
            "decision": decision,
            "has_design": "yes" if self.summary is not None else "",
            "deployment": f"{where} (answer to Q-001). One container image per release; "
            "configuration from environment variables."
            if where
            else "[To be determined: waiting for the answer to Q-001.]",
            "success": f"{target} (answer to Q-002)."
            if target
            else "[To be determined: waiting for the answer to Q-002.]",
        }

    def complete(self) -> bool:
        return all(self.status(p) == "complete" for p in self.documents)

    def status(self, path: str) -> str | None:
        from compose.consolidation.summary import front_matter

        data = front_matter(self.consolidation / path)
        return str(data.get("status")) if data else None

    def write_documents(self, status: str) -> list[Act]:
        facts = self.facts()
        acts = []
        for path in self.documents:
            text = consolidation_document(path, self.specs.get(path) or {}, facts, status)
            acts.append(self.c.write(f".consolidation/{path}", text))
        adr = ADR.format(project=facts["project"], decision=facts["decision"],
                         date=time.strftime("%Y-%m-%d"))  # fmt: skip
        acts.append(self.c.write(".consolidation/decisions/ADR-001-application-shape.md", adr))
        return acts

    def coverage(self, acts: list[Act], answered: bool) -> Act:
        """The coverage record for what ``acts`` write (and what is already on disk)."""
        written = {rel: text for act in acts for rel, text in act.write.items()}

        def text_of(path: str) -> str:
            rel = f".consolidation/{path}"
            return written.get(rel) or (self.c.cwd / rel).read_text()

        entries = []
        for area in self.areas:
            asked = ASKED.get(area.id)
            if asked and not answered:
                entry = {"area": area.id, "status": "needs-person", "basis": "",
                         "questions": [asked], "round": 1}  # fmt: skip
            elif asked:
                entry = {"area": area.id, "status": "settled", "basis": f"answer to {asked}",
                         "questions": [asked], "round": 2}  # fmt: skip
            elif area.ask == "person":
                basis = ".consolidation/design-summary.md" if self.summary else "README.md"
                entry = {"area": area.id, "status": "settled", "basis": basis,
                         "questions": [], "round": 1}  # fmt: skip
            else:
                entry = {"area": area.id, "status": "inferred",
                         "basis": "the design summary and established practice",
                         "questions": [], "round": 1}  # fmt: skip
            entries.append(entry)
        record: dict[str, Any] = {
            "areas": entries,
            "documents": {p: body_hash(text_of(p)) for p in self.documents},
        }
        if self.recorded and self.summary is not None:
            record["design"] = {
                "revision": self.summary.revision,
                "items": [self._design_entry(i.id) for i in self.summary.items
                          if not i.withdrawn],
            }  # fmt: skip
        body = yaml.safe_dump(record, sort_keys=False, allow_unicode=True, width=100)
        return self.c.write(".consolidation/coverage.yml", body)

    @staticmethod
    def _design_entry(item: str) -> dict[str, Any]:
        covered = {
            "G": ["product/prd.md#goals-and-metrics"],
            "N": ["goal/problem.md#scope"],
            "A": ["product/prd.md#scope-boundaries"],
            "C": ["goal/requirements.md#stack"],
            "D": ["decisions/ADR-001-application-shape.md"],
        }
        if item == "O-1":
            return {"id": item, "covered_by": ["solution/architecture.md#deployment-target"],
                    "questions": ["Q-001"]}  # fmt: skip
        if item == "O-2":
            return {"id": item, "covered_by": ["goal/problem.md#success-criteria"],
                    "questions": ["Q-002"]}  # fmt: skip
        return {"id": item, "covered_by": covered.get(item[0], ["goal/open-questions.md"])}

    def write_questions(self, applied: bool) -> Act:
        found = {q.get("id"): q for q in self.questions}
        listed = [found.get(q["id"], dict(q)) for q in QUESTIONS]
        listed += [q for q in self.questions if q.get("id") not in {x["id"] for x in QUESTIONS}]
        if applied:
            for q in listed:
                if q.get("answer") is not None:
                    q["applied"] = True
        body = yaml.safe_dump({"questions": listed}, sort_keys=False, allow_unicode=True,
                              width=100)  # fmt: skip
        return self.c.write(".consolidation/questions.yml", QUESTIONS_HEADER + body)


def consolidation_draft(c: Ctx) -> Script:
    f = Foundation(c)
    sources = (c.task.args or "").replace("draft", "").split()
    acts = [*c.think("Reading every source and the code once, then drafting each document.")]
    acts += [c.read_file(s) for s in sources if (c.cwd / s).is_file()][:3]
    acts.append(c.read_file("README.md"))
    if f.complete():
        acts.append(c.say("Every document is complete; nothing new to ask. Refreshing the "
                          "coverage record against the current design summary."))  # fmt: skip
        acts += [f.coverage([], answered=True), f.write_questions(applied=True), c.cost(0.1, 0.3)]
        return Script(acts, final_text="Nothing new: every document is complete")
    docs = f.write_documents("draft")
    for i, act in enumerate(docs):
        acts.append(act)
        if i % 6 == 5:
            acts.append(c.say(f"Drafted {i + 1} of {len(docs)} documents."))
    acts += [
        f.coverage(docs, answered=False),
        f.write_questions(applied=False),
        c.bash("compose consolidation check", "No problems found."),
        c.say(f"Drafted {len(f.documents)} documents. 2 areas need a person (the deployment "
              "target and the success criteria) and the problem statement needs your "
              "approval: 3 questions in `.consolidation/questions.yml`."),
        c.cost(0.8, 2.4),
    ]  # fmt: skip
    return Script(acts, final_text="Drafted; 3 questions raised")


def consolidation_apply(c: Ctx) -> Script:
    f = Foundation(c)
    acts: list[Act] = [c.read_file(".consolidation/questions.yml")]
    answered = [q for q in f.questions if q.get("answer") is not None and not q.get("applied")]
    for q in answered:
        acts.append(c.say(f"Applying {q['id']}: {_clip(str(q['answer']), 80)}"))
    ready = all(f.answer(qid) for qid in ASKED.values())
    if not ready:
        acts += [c.say("Some answers are still missing; nothing to apply yet."), c.cost()]
        return Script(acts, final_text="Waiting for answers")
    if not answered and f.complete():
        acts += [c.say("No new answers; every document is already complete."), c.cost(0.01)]
        return Script(acts, final_text="Nothing to apply")
    docs = f.write_documents("complete")
    for act in docs:  # applying is quicker than drafting
        act.sleep = c.pause(0.15, 0.4)
    if f.answer("Q-003") == "approve":
        path = ".consolidation/goal/problem.md"
        text = docs[0].write.get(path, "")
        if text:
            stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            approval = f'approvals:\n- by: local\n  at: "{stamp}"\n  hash: {body_hash(text)}\n'
            docs[0].write[path] = text.replace("approvals: []\n", approval, 1)
    acts += docs
    acts += [
        f.coverage(docs, answered=True),
        f.write_questions(applied=True),
        c.bash("compose consolidation check", "No problems found."),
        c.say(f"Applied {len(answered)} answer(s); every document is complete."),
        c.cost(0.3, 1.0),
    ]
    return Script(acts, final_text="Answers applied; every document is complete")


def consolidation(c: Ctx) -> Script:
    args = (c.task.args or "").split()
    if args and args[-1] == "apply":
        return consolidation_apply(c)
    return consolidation_draft(c)


def consolidation_validate(c: Ctx) -> Script:
    """Reads only. PASS when every mandatory document is complete and the approval asked
    for (if any) was given; the last line is the verdict compose parses."""
    consolidation_dir = c.cwd / ".consolidation"
    if not consolidation_dir.is_dir():
        return Script(
            [c.say("No .consolidation/ folder.")], final_text="CONSOLIDATION: FAIL (1 incomplete)"
        )
    f = Foundation(c)
    rows, failing = [], 0
    for path in f.documents:
        state = f.status(path) or "missing"
        text = (
            (consolidation_dir / path).read_text() if (consolidation_dir / path).is_file() else ""
        )
        if state == "complete" and "[To be determined" in text:
            state = "draft"
        if state not in ("complete", "n/a"):
            failing += 1
        rows.append(f"| {path} | {state} |")
    approval = next((q for q in f.questions if q.get("kind") == "approval"), None)
    if (
        approval is not None
        and approval.get("answer") != "approve"
        and not approval.get("obsolete")
    ):
        failing += 1
        rows.append(f"| goal/problem.md | unapproved ({approval.get('approver')}) |")
    table = "| Document | State |\n|---|---|\n" + "\n".join(rows)
    verdict = (
        "CONSOLIDATION: PASS" if failing == 0 else f"CONSOLIDATION: FAIL ({failing} incomplete)"
    )
    acts = [
        *c.think("Checking every mandatory document against the manifest."),
        c.bash("awk 'n>=2; /^---$/ && n<2 {n++}' .consolidation/goal/problem.md"
               " | git hash-object --stdin", body_hash(c.read(".consolidation/goal/problem.md"))),
        c.say(table),
        c.cost(0.1, 0.4),
    ]  # fmt: skip
    return Script(acts, final_text=f"{table}\n\n{verdict}")
