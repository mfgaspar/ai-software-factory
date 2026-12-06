"""The consolidation-* skills' shipped data: manifest, templates, starter config, skills, thinkers.

Skills are prose, so these tests check structure: the manifest is consistent, templates
carry the right front matter, the body-hash command behaves, and no skill inlines a template.
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path
from typing import Any

import pytest
import yaml

from compose.engines.claude.install import ASSETS
from tests.unit.test_assets import CONSOLIDATION_PENDING, CONSOLIDATION_SKILLS, frontmatter

TEMPLATES = ASSETS / "templates" / "consolidation"
SKILLS = ASSETS / "skills"
SHIPPED_CONSOLIDATION = [name for name in CONSOLIDATION_SKILLS if name not in CONSOLIDATION_PENDING]


def load_manifest() -> dict[str, Any]:
    data = yaml.safe_load((TEMPLATES / "manifest.yml").read_text())
    assert isinstance(data, dict)
    return data


MANIFEST = load_manifest()
DOCUMENTS: dict[str, dict[str, Any]] = MANIFEST["documents"]


def split(text: str) -> tuple[dict[str, Any], str]:
    match = re.match(r"^---\n(.*?)\n---\n(.*)$", text, re.S)
    assert match, "no front matter"
    data = yaml.safe_load(match.group(1))
    assert isinstance(data, dict)
    return data, match.group(2)


def body_hash(path: Path) -> str:
    command = MANIFEST["hash_command"].replace("FILE", f"'{path}'")
    proc = subprocess.run(["sh", "-c", command], check=True, capture_output=True, text=True)
    return proc.stdout.strip()


# ---------------------------------------------------------------------- manifest


def test_manifest_documents_and_order_agree() -> None:
    assert MANIFEST["walk_order"] == list(DOCUMENTS)  # same set, written in walk order
    staged = [path for stage in MANIFEST["stages"] for path in stage["documents"]]
    assert sorted(staged) == sorted(DOCUMENTS)
    assert len(staged) == len(set(staged))
    # stages follow walk order
    order = MANIFEST["walk_order"]
    assert staged == sorted(staged, key=order.index)


def test_manifest_references_resolve() -> None:
    for path, entry in DOCUMENTS.items():
        assert (TEMPLATES / entry["template"]).is_file(), path
        for dep in entry["depends_on"]:
            assert dep in DOCUMENTS, f"{path} depends on unknown {dep}"
        assert entry["produced_by"] in CONSOLIDATION_SKILLS, path
        for skill in entry.get("stage_skills", []):
            assert skill in CONSOLIDATION_SKILLS
        for key in ("adr_template", "spec_template"):
            if key in entry:
                assert (TEMPLATES / entry[key]).is_file()
    for template in [*MANIFEST["companions"].values(), *MANIFEST["helpers"].values()]:
        assert (TEMPLATES / template).is_file(), template
    assert (TEMPLATES / MANIFEST["config_template"]).is_file()
    assert set(MANIFEST["question_strategies"].values()) <= set(CONSOLIDATION_SKILLS)


def test_never_na_documents_cannot_be_na() -> None:
    for path in MANIFEST["never_na"]:
        assert DOCUMENTS[path]["allow_na"] is False
        assert DOCUMENTS[path]["mandatory"] is True
    others = set(DOCUMENTS) - set(MANIFEST["never_na"])
    assert all(DOCUMENTS[p]["allow_na"] for p in others)


# --------------------------------------------------------------------- templates


@pytest.mark.parametrize("path", list(DOCUMENTS))
def test_document_template(path: str) -> None:
    entry = DOCUMENTS[path]
    front, body = split((TEMPLATES / entry["template"]).read_text())
    assert front["status"] == "draft"
    assert front["reason"] == ""
    assert front["depends_on"] == entry["depends_on"]
    assert front["reviewed"] == {"hash": "", "deps": {}}
    assert front["sources"] == [] and front["approvals"] == []
    assert any(marker in body for marker in MANIFEST["placeholder_markers"])
    headings = set(re.findall(r"^## (.+)$", body, re.M))
    for section in entry["required_sections"]:
        assert section in headings, f"{path} lacks '## {section}'"


def test_contract_and_adr_templates() -> None:
    front, _ = split((TEMPLATES / "contracts/api.md").read_text())
    assert front["spec"] == ""  # optional: only an existing published contract
    adr, body = split((TEMPLATES / "decisions/adr.md").read_text())
    assert adr["status"] == "proposed"
    assert "## Decision" in body
    questions = (TEMPLATES / "goal/open-questions.md").read_text()
    for field in ("**Status:**", "**Strategy:**", "**Blocking:**"):
        assert field in questions


# Which areas settle each required section. Every section must be covered, so an area list
# can't drift away from the template it rates.
SECTION_AREAS: dict[str, dict[str, list[str]]] = {
    "goal/problem.md": {
        "Problem": ["problem"],
        "Why This Matters": ["why-it-matters"],
        "Scope": ["scope"],
        "Success Criteria": ["success-criteria"],
    },
    "goal/stakeholders.md": {"Stakeholders": ["primary-users", "others-affected", "misuse"]},
    "goal/requirements.md": {
        "Non-functional requirements": [
            "data-protection",
            "performance",
            "availability",
            "accessibility",
        ],
        "Constraints": ["stack", "compliance"],
        "Standards": ["testing", "coding-standards"],
    },
    "goal/open-questions.md": {"Questions": ["blocking-unknowns"]},
    "goal/glossary.md": {"Terms": ["terms"]},
    "solution/solution.md": {
        "Approach": ["approach"],
        "Why this approach": ["approach"],
        "Alternatives considered": ["alternatives"],
        "Risks and assumptions": ["risks"],
    },
    "failures/failures.md": {
        "Failure modes": ["failure-modes"],
        "Cross-cutting patterns": ["cross-cutting-patterns"],
        "Management plans": ["management-plans"],
    },
    "failures/fmea.md": {
        "Scope": ["scope"],
        "Scales": ["scales"],
        "Worksheet": ["worksheet"],
        "Actions": ["actions"],
    },
    "solution/architecture.md": {
        "Context": ["context"],
        "Components": ["components"],
        "Data flows": ["data-flows"],
        "Deployment": ["deployment-target"],
        "Cross-cutting concerns": ["cross-cutting"],
        "Threat model": ["threat-model"],
    },
    "decisions/index.md": {"Decisions": ["decisions"]},
    "product/prd.md": {
        "Overview": ["overview"],
        "Users and personas": ["personas"],
        "Goals and metrics": ["goals-and-metrics"],
        "Scope boundaries": ["scope-boundaries"],
        "Product principles": ["principles"],
    },
    "product/ux-standards.md": {
        "Surfaces and navigation": ["surfaces"],
        "Interaction patterns": ["interaction"],
        "Accessibility and localization": ["accessibility-localization"],
        "Design system": ["design-system"],
        "State conventions": ["states"],
    },
    "product/ai-behaviour.md": {
        "Where models are used": ["uses"],
        "Models and prompts": ["models"],
        "Evaluation": ["evaluation"],
        "Limits and fallbacks": ["limits"],
    },
    "contracts/api.md": {
        "Overview": ["overview"],
        "Authentication": ["authentication"],
        "Conventions": ["conventions"],
        "Errors": ["errors"],
        "Versioning": ["versioning"],
    },
    "contracts/integrations.md": {
        "External systems": ["systems"],
        "Contracts and limits": ["contracts"],
        "Test environments": ["test-environments"],
        "Failure handling": ["failure-handling"],
    },
    "data/data-model.md": {
        "Core entities": ["entities"],
        "Entity relationship diagram": ["entities"],
        "Data rules": ["data-rules"],
        "Migrations": ["migrations"],
        "Retention": ["retention"],
    },
    "ops/setup-guide.md": {
        "Prerequisites": ["prerequisites"],
        "Environments": ["environments"],
        "Local setup": ["local-setup"],
        "Configuration": ["configuration"],
        "Secrets handling": ["secrets"],
        "Troubleshooting": ["troubleshooting"],
    },
    "engineering/conventions.md": {
        "Repository layout": ["layout"],
        "Patterns to follow": ["patterns"],
        "Patterns to avoid": ["anti-patterns"],
        "Naming and style": ["style"],
    },
    "quality/test-strategy.md": {
        "Test levels": ["test-levels"],
        "What a change must include": ["change-rules"],
        "Test data": ["test-data"],
        "Quality gates": ["quality-gates"],
        "Definition of done": ["definition-of-done"],
    },
    "engineering/security-standards.md": {
        "Secure coding rules": ["secure-coding"],
        "Access rules": ["access"],
        "Dependencies and licences": ["dependencies"],
        "Security testing": ["security-testing"],
    },
    "ops/delivery.md": {
        "Branching and review": ["branching"],
        "Build and release": ["release"],
        "Rollback": ["rollback"],
        "Observability": ["observability"],
        "Alerts and runbook": ["alerts"],
    },
    "engineering/agent-guardrails.md": {
        "What an agent may do alone": ["autonomy"],
        "What needs a person": ["approval"],
        "Protected paths": ["protected-paths"],
        "Limits": ["limits"],
        "Review": ["review"],
    },
    "solution/solution-summary.md": {"Summary": ["summary"]},
    "summary.md": {},
}
MULTIPLE_AREAS = {"goal/open-questions.md#blocking-unknowns", "decisions/index.md#decisions"}


def test_every_document_lists_its_areas() -> None:
    multiple = set()
    for path, entry in DOCUMENTS.items():
        areas = entry["areas"]
        ids = [area["id"] for area in areas]
        assert ids and len(ids) == len(set(ids)), path
        for area in areas:
            assert re.fullmatch(r"[a-z]+(-[a-z]+)*", area["id"]), (path, area)
            assert area["ask"] in ("person", "default"), (path, area)
            assert area["what"].endswith("."), (path, area)
            if area.get("multiple"):
                assert area["ask"] == "person"
                multiple.add(f"{path}#{area['id']}")
            # a person area says what counts as stated; a multiple one counts its items
            single = area["ask"] == "person" and not area.get("multiple")
            assert ("stated" in area) == single, (path, area)
            if single:
                assert area["stated"].endswith("."), (path, area)
        covers = SECTION_AREAS[path]
        assert sorted(covers) == sorted(entry["required_sections"]), path
        covered = {name for names in covers.values() for name in names}
        assert covered <= set(ids), path
        if covers:
            assert covered == set(ids), f"{path}: an area settles no required section"
    assert multiple == MULTIPLE_AREAS
    assert isinstance(MANIFEST["question_cap"], int) and MANIFEST["question_cap"] > 0


def test_coverage_file_is_a_companion() -> None:
    assert MANIFEST["companions"]["coverage.yml"] == "coverage.yml"
    text = (TEMPLATES / "coverage.yml").read_text()
    assert yaml.safe_load(text) == {"areas": [], "documents": {}}
    for status in ("settled", "inferred", "needs-person", "not-applicable"):
        assert status in text
    assert "`area`" in (TEMPLATES / "questions.yml").read_text()


def test_starter_config_shows_how_to_change_an_area() -> None:
    text = (TEMPLATES / "config.yml").read_text()
    assert "# areas:" in text
    known = {f"{path}#{area['id']}" for path, entry in DOCUMENTS.items() for area in entry["areas"]}
    named = re.findall(r"^#   ([a-z/-]+\.md#[a-z-]+): \{ask: (person|default)\}", text, re.M)
    assert len(named) == 2
    for area, _ask in named:
        assert area in known, area


def test_starter_config_is_valid_and_names_real_documents() -> None:
    text = (TEMPLATES / "config.yml").read_text()
    assert yaml.safe_load(text) is None  # everything commented out
    example = "\n".join(line[2:] for line in text.splitlines() if line.startswith("# "))
    known = set(DOCUMENTS) | {"ops/runbook.md"}  # the example custom document
    for path in re.findall(r"(?<![\w./-])[a-z-]+/[a-z-]+\.md\b", example):
        assert path in known, path
    for key in ("setup", "mandatory", "not_applicable", "documents", "approvals", "stale_fails"):
        assert f"# {key}:" in text
    for path in DOCUMENTS:  # the starter lists every shipped document
        assert f"#   {path} " in text, path


def test_fmea_is_optional_and_built_from_the_failure_documents() -> None:
    entry = DOCUMENTS["failures/fmea.md"]
    assert entry["mandatory"] is False and entry["depends_on"] == ["failures/failures.md"]
    optional = [path for path, doc in DOCUMENTS.items() if not doc["mandatory"]]
    assert optional == [
        "goal/glossary.md",
        "failures/fmea.md",
        "product/ai-behaviour.md",
        "contracts/integrations.md",
        "engineering/security-standards.md",
        "ops/delivery.md",
    ]
    configure = skill_body("consolidation-configure")
    for path in optional:  # the setup skill knows when to propose each one
        assert f"`{path}`" in configure, path
    config = (TEMPLATES / "config.yml").read_text()
    assert "#   add: [failures/fmea.md]" in config and "#   scores: false" in config
    fmea = skill_body("consolidation-fmea")
    for key in ("fmea.scores", "mandatory.add", "FM-001", "never renumber", "S × O × D"):
        assert key in fmea, key
    assert "`mandatory: false`" in skill_body("consolidation")
    assert "`mandatory: false`" in skill_body("consolidation-validate")
    assert "failures/fmea.md" in skill_body("consolidation-configure")


def test_setup_is_asked_unless_the_config_is_static() -> None:
    text = (TEMPLATES / "config.yml").read_text()
    assert "# setup: dynamic" in text and "dynamic (default)" in text and "static " in text
    configure = skill_body("consolidation-configure")
    for key in ("`setup: static`", "**dynamic**", "never the agreement", "checklist of"):
        assert key in configure, key
    assert "leave every explanatory comment and example in place" in configure
    consolidation = skill_body("consolidation")
    assert "Raise it even when a brief" in consolidation and "`setup: static`" in consolidation


# --------------------------------------------------------------------- body hash


def test_body_hash_ignores_front_matter_only(tmp_path: Path) -> None:
    source = (TEMPLATES / "goal/problem.md").read_text()
    doc = tmp_path / "problem.md"
    doc.write_text(source)
    original = body_hash(doc)
    assert re.fullmatch(r"[0-9a-f]{40}", original)

    doc.write_text(source.replace("status: draft", "status: complete", 1))
    assert body_hash(doc) == original  # confirming doesn't change the fingerprint

    doc.write_text(source.replace("## Scope", "## Scope!", 1))
    assert body_hash(doc) != original

    doc.write_text(source + "\n---\n\nafter a horizontal rule\n")
    assert body_hash(doc) != original  # a `---` in the body is content


def test_body_hash_handles_spaces_in_paths(tmp_path: Path) -> None:
    doc = tmp_path / "a folder" / "doc.md"
    doc.parent.mkdir()
    doc.write_text("---\nstatus: draft\n---\nbody\n")
    assert len(body_hash(doc)) == 40


# ------------------------------------------------------------------------ skills


def template_blocks() -> list[str]:
    """Distinctive multi-line chunks of every template, which no SKILL.md may contain."""
    blocks: list[str] = []
    for path in TEMPLATES.rglob("*"):
        if not path.is_file() or path.suffix not in {".md", ".yml", ".yaml"}:
            continue
        lines = [line for line in path.read_text().splitlines() if line.strip()]
        for i in range(len(lines) - 2):
            chunk = "\n".join(lines[i : i + 3])
            if len(chunk) > 60:
                blocks.append(chunk)
    return blocks


BLOCKS = template_blocks()


@pytest.mark.parametrize("skill", SHIPPED_CONSOLIDATION)
def test_skill_inlines_no_template(skill: str) -> None:
    text = "\n".join(
        line for line in (SKILLS / skill / "SKILL.md").read_text().splitlines() if line.strip()
    )
    leaked = [block for block in BLOCKS if block in text]
    assert leaked == []


@pytest.mark.parametrize("skill", SHIPPED_CONSOLIDATION)
def test_skill_reads_the_manifest(skill: str) -> None:
    _, body = frontmatter(SKILLS / skill / "SKILL.md")
    assert ".compose/templates/consolidation/manifest.yml" in body
    assert ".consolidation/" in body


def skill_body(skill: str) -> str:
    return frontmatter(SKILLS / skill / "SKILL.md")[1]


def test_validate_skill_covers_every_rule() -> None:
    body = skill_body("consolidation-validate")
    assert "hash_command" in body and ".consolidation/config.yml" in body
    assert "CONSOLIDATION: PASS" in body and "CONSOLIDATION: FAIL (<n> incomplete)" in body
    for state in (
        "missing",
        "invalid-n/a",
        "draft",
        "edited",
        "blocked",
        "unapproved",
        "complete",
        "stale",
        "outdated",
    ):
        assert f"**{state}**" in body, state
    for key in (
        "placeholder_markers",
        "required_sections",
        "never_na",
        "stale_fails",
        "not_applicable",
        "approvals",
        "**Blocking:** yes",
        "reconsider",
    ):
        assert key in body, key
    assert "never writes" in body


def test_configure_and_approve_skills() -> None:
    configure = skill_body("consolidation-configure")
    for key in (
        ".consolidation/config.yml",
        "config.yml",
        "never_na",
        "`auto` mode",
        "commented out",
    ):
        assert key in configure, key
    approve = skill_body("consolidation-approve")
    for key in ("hash_command", "**draft**", "**edited**", "**stale**", "on someone else's behalf"):
        assert key in approve, key
    assert "`auto` mode" in approve and "never records approvals" in approve


PORTED = [
    "consolidation",
    "consolidation-problem",
    "consolidation-discovery-prototype",
    "consolidation-discovery-research",
    "consolidation-solution",
    "consolidation-architecture",
    "consolidation-decision",
    "consolidation-message",
    "consolidation-failure-brainstorming",
    "consolidation-failure-analysis",
    "consolidation-failure-management",
]
THINKERS = [
    "adversarial-analysis-thinker",
    "codebase-scanner-thinker",
    "general-thinker",
    "human-factors-thinker",
    "security-catalog-thinker",
    "security-thinker",
]


@pytest.mark.parametrize("skill", [s for s in PORTED if s in SHIPPED_CONSOLIDATION])
def test_ported_skill_keeps_its_license(skill: str) -> None:
    folder = SKILLS / skill
    license_text = (folder / "LICENSE.txt").read_text()
    assert "MIT License" in license_text and "Microsoft Corporation" in license_text


@pytest.mark.parametrize("skill", SHIPPED_CONSOLIDATION)
def test_skill_writes_only_known_documents(skill: str) -> None:
    """Every `.consolidation/<path>.md` a skill names is a manifest document, companion, or a
    documented family of files (ADRs, failure modes, brainstorming output, prototypes)."""
    body = skill_body(skill)
    # the design summary and its revision in progress: compose's files, written by the brainstorming
    summary = {"design-summary.md", "design-summary.next.md"}
    known = set(DOCUMENTS) | set(MANIFEST["companions"]) | {"messaging.md"} | summary
    families = (
        "decisions/ADR-",
        "failures/failure-",
        "failures/brainstorming/",
        "prototypes/",
        "goal/discovery/",
        "templates/",
        "contracts/",
    )
    for path in re.findall(r"\.consolidation/([\w./<>-]+\.md)", body):
        assert path in known or path.startswith(families), f"{skill}: .consolidation/{path}"


def test_brainstorming_skill_ships_with_its_license() -> None:
    root = SKILLS / "consolidation-brainstorming"
    assert "MIT" in (root / "LICENSE.txt").read_text()
    text = (root / "SKILL.md").read_text()
    assert "name: consolidation-brainstorming" in text
    assert (
        ".consolidation/design-summary.md" in text
        and ".consolidation/design-summary.next.md" in text
    )
    assert "docs/superpowers/specs" not in text and "writing-plans" not in text


def test_brainstorming_template_parses_cleanly() -> None:
    from compose.consolidation import design

    text = (SKILLS / "consolidation-brainstorming" / "SKILL.md").read_text()
    block = re.search(r"```markdown\n(---\n.*?)```", text, re.S)
    assert block, "no template block"
    summary, found = design.parse(block.group(1))
    assert found == [] and summary is not None
    assert summary.status == "draft" and summary.revision == 1
    assert {item.id[0] for item in summary.items} == set(design.PREFIXES)


def test_consolidation_skill_reads_the_design_summary_and_writes_the_design_section() -> None:
    text = (SKILLS / "consolidation" / "SKILL.md").read_text()
    assert "design-summary.md" in text and "design:" in text and "covered_by" in text


def test_produced_by_skills_are_all_shipped() -> None:
    for entry in DOCUMENTS.values():
        for skill in [entry["produced_by"], *entry.get("stage_skills", [])]:
            assert (SKILLS / skill / "SKILL.md").is_file(), skill


def test_orchestrator_runs_the_whole_flow() -> None:
    body = skill_body("consolidation")
    for step in (
        "### 0. Assess",
        "### 1. Inputs",
        "### 2. Configure",
        "### 3. Scaffold",
        "### 4. Infer",
        "### 5. Stages",
        "### 6. Recheck",
        "### 7. Approve",
        "### 8. Validate",
    ):
        assert step in body, step
    # the skills it calls by name; producing skills are reached through `produced_by`
    for skill in (
        "consolidation-configure",
        "consolidation-validate",
        "consolidation-approve",
        "consolidation-decision",
        "consolidation-failure-brainstorming",
        "consolidation-failure-analysis",
        "consolidation-failure-management",
    ):
        assert f"`{skill}`" in body, skill
    assert "question_strategies" in body and "produced_by" in body
    assert "`auto` **never**" in body
    assert "Never overwrite confirmed work" in body


def test_thinkers_ship_with_their_prerequisites() -> None:
    folder = SKILLS / "consolidation-failure-brainstorming" / "thinkers"
    assert sorted(p.stem for p in folder.glob("*.md")) == THINKERS
    brainstorming = skill_body("consolidation-failure-brainstorming")
    for name in THINKERS:
        front, body = split((folder / f"{name}.md").read_text())
        assert front["name"] == name
        prerequisites = front["prerequisites"]
        for path in [*prerequisites.get("required", []), *prerequisites.get("recommended", [])]:
            assert path in DOCUMENTS, f"{name}: {path}"
        assert "failures/brainstorming/" in body
        assert ".consolidation-protocol" not in body
        assert name in brainstorming


def test_software_document_skills() -> None:
    assert "spec:" in skill_body("consolidation-api-contracts")
    assert "erDiagram" in skill_body("consolidation-data-model")
    assert "stateDiagram" in skill_body("consolidation-ux-standards")
    assert "G-" in skill_body("consolidation-prd")
    setup = skill_body("consolidation-setup-guide")
    assert "secret" in setup.lower() and "never" in setup.lower()


def test_no_consolidation_skill_mentions_the_original_folder() -> None:
    for skill in SHIPPED_CONSOLIDATION:
        assert ".consolidation-protocol" not in (SKILLS / skill / "SKILL.md").read_text(), skill


def test_consolidation_holds_no_feature_level_what() -> None:
    """Functional requirements and features are compose's; consolidation holds why, rules, how."""
    for path in TEMPLATES.rglob("*.md"):
        text = path.read_text()
        assert not re.search(r"\bFR-0", text), path
        assert "## Features" not in text and "## Screens" not in text, path
    requirements = (TEMPLATES / "goal/requirements.md").read_text()
    for prefix in ("NFR-001", "CON-001", "STD-001"):
        assert prefix in requirements


MEMORY_READERS = {
    "compose-specify": "specify",
    "compose-clarify": "clarify",
    "compose-plan": "plan",
    "compose-tasks": "tasks",
    "compose-implement": "implement",
    "compose-converge": "implement",
    "compose-bug-fix": "implement",
    "compose-analyze": "analyze",
}


def test_compose_steps_follow_consolidation() -> None:
    guide = ASSETS / "templates" / "compose" / "consolidation.md"
    text = guide.read_text()
    assert "memory-index" in text and "always at" in text
    for step in ("plan", "tasks", "implement", "analyze"):
        assert f"| {step} |" in text
    for name in MEMORY_READERS:
        body = (ASSETS / "skills" / name / "SKILL.md").read_text()
        assert "memory index" in body and "<!-- memory-index: … -->" in body, name
        assert ".compose/templates/compose/consolidation.md" in body, name
        # feature work reads .compose/memory/ only: never the consolidation workshop
        assert ".consolidation" not in body and "consolidation.guide" not in body, name
        assert f"`{MEMORY_READERS[name]}` step" in body or name == "compose-analyze", name
    assert "**Serves**" in (ASSETS / "templates" / "compose" / "spec.md").read_text()
    assert (
        "### Fidelity Consolidation check"
        in (ASSETS / "templates" / "compose" / "plan.md").read_text()
    )


def test_orchestrator_modes_and_phases() -> None:
    body = skill_body("consolidation")
    for word in ("interactive", "auto", "mixed", "draft", "apply"):
        assert f"`{word}`" in body, word
    assert "`mixed` (default)" in body and "run **mixed**: it is the default" in body
    for key in (
        "questions.yml",
        "obsolete",
        "round",
        "`details`",
        "`setup`",
        "`review`",
        "`approval`",
    ):
        assert key in body, key
    assert "COMPOSE_RUN_ID" in body and "never ask anything" in body
    assert "**4** rounds" in body
    assert "only** from a recorded `confirm` review answer" in body
    # every open item is asked in the draft round, never found after the review
    assert "Raise them all now, in this round" in body
    assert "raise those as `gap` questions instead and no\n   review this round" in body
    assert 'Never write "(recommended)" into an option' in body


def test_questions_file_is_a_companion() -> None:
    assert MANIFEST["companions"]["questions.yml"] == "questions.yml"
    data = yaml.safe_load((TEMPLATES / "questions.yml").read_text())
    assert data == {"questions": []}


def test_skills_know_the_questions_file() -> None:
    configure = skill_body("consolidation-configure")
    assert "`draft`: proposal form" in configure and "setup" in configure
    for skill in ("consolidation-approve", "consolidation-validate"):
        body = skill_body(skill)
        assert "questions.yml" in body, skill
        assert "answered_by" in body and "answered_at" in body, skill


def test_constitution_skill_leaves_a_generated_index_alone() -> None:
    body = (SKILLS / "compose-constitution" / "SKILL.md").read_text()
    assert "If it is generated, stop" in body
    assert "<!-- memory-index: … -->" in body and "generated-from-clarity" in body
    assert "## `from-consolidation`" not in body and "Never edit `.consolidation/`" not in body


def test_every_document_says_what_it_holds_and_when_to_read_it() -> None:
    from compose.consolidation.memory import STEPS

    for path, entry in DOCUMENTS.items():
        block = entry["memory"]
        assert block["summary"].strip().endswith("."), path
        assert block["read_at"] and set(block["read_at"]) <= set(STEPS), path
        assert "analyze" in block["read_at"], path  # the backstop reads everything
        assert block["read_at"] != ["analyze"] or block["read_when"], path
    extras = MANIFEST["memory"]
    assert extras["adr"]["read_when"] and extras["feature_ideas"]["read_at"] == ["specify"]
    config = (TEMPLATES / "config.yml").read_text()
    assert "#     memory:" in config and "read_when" in config
    assert "`read_at`" in skill_body("consolidation-configure")


def test_no_builtin_workflow_runs_the_old_constitution_step() -> None:
    builtins = ASSETS.parent / "workflows" / "builtins"
    for name in ("consolidation", "consolidation-validate"):
        text = (builtins / name / "workflow.yml").read_text()
        assert "action: publish-memory" in text, name
        assert "stamp-constitution" not in text and "compose-constitution" not in text, name


def test_skills_ask_a_person_only_what_needs_one() -> None:
    body = skill_body("consolidation")
    assert "## Ask a person only what needs a person" in body
    assert "the area's `ask` rule decides" in body
    for name in (
        "consolidation-api-contracts",
        "consolidation-architecture",
        "consolidation-data-model",
        "consolidation-decision",
        "consolidation-discovery-prototype",
        "consolidation-discovery-research",
        "consolidation-failure-analysis",
        "consolidation-failure-management",
        "consolidation-fmea",
        "consolidation-message",
        "consolidation-prd",
        "consolidation-problem",
        "consolidation-setup-guide",
        "consolidation-solution",
        "consolidation-ux-standards",
        "consolidation-glossary",
        "consolidation-ai-behaviour",
        "consolidation-integrations",
        "consolidation-conventions",
        "consolidation-test-strategy",
        "consolidation-security-standards",
        "consolidation-delivery",
        "consolidation-guardrails",
    ):
        skill = skill_body(name)
        assert "## Questions" in skill, name
        assert "Ask a person only what a person must answer" in skill, name


# ---------------------------------------------------------------------- areas in the skills

AREA_SKILLS = [
    "consolidation-problem",
    "consolidation-solution",
    "consolidation-architecture",
    "consolidation-prd",
    "consolidation-ux-standards",
    "consolidation-api-contracts",
    "consolidation-data-model",
    "consolidation-setup-guide",
    "consolidation-fmea",
    "consolidation-message",
    "consolidation-failure-analysis",
    "consolidation-failure-management",
    "consolidation-glossary",
    "consolidation-ai-behaviour",
    "consolidation-integrations",
    "consolidation-conventions",
    "consolidation-test-strategy",
    "consolidation-security-standards",
    "consolidation-delivery",
    "consolidation-guardrails",
]


def test_orchestrator_decides_questions_from_the_areas() -> None:
    body = skill_body("consolidation")
    assert "### Areas and the coverage record" in body
    section = body.split("### Areas and the coverage record")[1].split("### `draft`")[0]
    for text in (
        "`.consolidation/coverage.yml`",
        "`person`",
        "`default`",
        "`needs-person`",
        "`not-applicable`",
        "nothing stated",
        "**The record is sticky.**",
        "**New material.**",
        "**An answer.**",
        "**A person's edit.**",
        "**One pass.**",
        "**The cap.**",
        "`question_cap`",
        "`compose consolidation check`",
        "confirmed document",
        "goal/open-questions.md#blocking-unknowns",
        "decisions/index.md#decisions",
        "`stated` test",
        "**What a conflict is.**",
        "a plan, roadmap, proposal, design note or changelog",
        "whose `what` covers the disputed fact",
        'basis "no open item"',
    ):
        assert text in section, text
    decision = " ".join(skill_body("consolidation-decision").split())
    assert "Write an ADR only for an **open fork**" in decision
    assert "Write no ADR for it and ask nothing about it" in decision
    assert "- `area`: gap and conflict questions only" in body
    draft = body.split("### `draft`")[1].split("### `apply`")[0]
    apply = body.split("### `apply`")[1].split("### `mixed`")[0]
    for phase in (draft, apply):
        assert "**Check before you finish**" in phase
        assert "**Areas and the coverage record**" in phase
    assert "`coverage.yml`\n   rates `inferred`" in apply  # the review lists them from the record
    interactive = body.split("### `interactive`")[1].split("### `auto`")[0]
    # without a summary interactive leaves the record alone; with one it accounts for it
    assert "Without a recorded design summary it neither reads nor\nwrites `coverage.yml`" in (
        interactive
    )
    assert "it writes the `design:` section of `coverage.yml`, and only that section" in " ".join(
        interactive.split()
    )


@pytest.mark.parametrize("skill", AREA_SKILLS)
def test_document_skills_return_gaps_by_area(skill: str) -> None:
    body = " ".join(skill_body(skill).split())
    assert "keyed by area id" in body, skill
    assert "at most one per area" in body, skill
    assert "`settled` and `inferred` area as it is" in body, skill


def test_blocking_unknowns_and_decisions_are_steadied() -> None:
    problem = " ".join(skill_body("consolidation-problem").split())
    assert "`yes` only when the possible answers lead to different approaches" in problem
    assert "goal/open-questions.md#blocking-unknowns" in problem
    decision = " ".join(skill_body("consolidation-decision").split())
    assert "decisions/index.md#decisions" in decision
    assert "is not written again" in decision


def test_configure_keeps_area_rules() -> None:
    body = " ".join(skill_body("consolidation-configure").split())
    assert "## Areas" in skill_body("consolidation-configure")
    assert "Keep the `areas` the file already has" in body
    assert "never in `auto` or `draft`" in body


def test_brainstorming_skill_documents_blocks() -> None:
    text = (SKILLS / "consolidation-brainstorming" / "SKILL.md").read_text()
    assert "```compose-question" in text
    assert "```compose-handoff" in text
    lowered = text.lower()
    assert "ask for approval" not in lowered
    assert "asking them to approve" not in lowered
    assert "ends by asking" not in lowered
    approval = text[text.index("## Hand-over") : text.index("## Format fixes")]
    assert "`compose-handoff` block" in approval
    assert "no question" in approval
    # in the app Fidelity Consolidation starts from the hand-over: no section is named Approval
    assert "**Approval**" not in text and "## Approval" not in text
    assert "`compose consolidation` is next" not in text


def test_consolidation_skill_documents_consolidation() -> None:
    body = skill_body("consolidation")
    start = body.index("## Two starting points")
    section = body[start : body.index("\n## ", start + 1)]
    assert "`.compose/memory/`" in section
    # a new project drafts everything; an existing one consolidates and changes only what changes
    assert "**New project**" in section and "draft every document" in section
    assert "**Existing project**" in section
    for word in ("gaps", "overlaps", "conflicts"):
        assert word in section
    assert "change only what changes" in section
    assert "leave it untouched" in section
    # notes the team gave while it waited are context for the questions, never answers
    notes = body[body.index("### Notes from the team") :]
    assert "never an answer" in notes
