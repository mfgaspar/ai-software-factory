"""Structured blocks an agent reply can end with: a question card or a handoff request.

Only the last fenced block of a reply counts. ``compose-question`` carries a YAML body,
``compose-handoff`` is a bare marker. Anything malformed falls back to plain prose. Text
after the block (a closing sentence) is kept, after the prose before it.
"""

from __future__ import annotations

import re
from typing import Literal

import yaml
from pydantic import BaseModel, ValidationError

_FENCE = re.compile(r"^```([\w-]*)[ \t]*\n(.*?)^```[ \t]*$", re.DOTALL | re.MULTILINE)
_KINDS = ("compose-question", "compose-handoff")


class QuestionBlock(BaseModel):
    select: Literal["single", "multiple", "text"]
    prompt: str
    details: list[str] = []
    options: list[str] = []
    recommended: list[str] = []
    allow_other: bool = True


class HandoffBlock(BaseModel):
    """The agent asks to hand the foundation over to Fidelity Consolidation."""


def parse_reply(text: str) -> tuple[str, QuestionBlock | HandoffBlock | None, list[str]]:
    """Split a reply into (prose, block, warnings). The prose is the text around the block:
    before it, then any text after it."""
    fences = list(_FENCE.finditer(text))
    if not fences or fences[-1].group(1) not in _KINDS:
        return text, None, []
    last = fences[-1]
    warnings: list[str] = []
    prose = text[: last.start()].rstrip()
    after = text[last.end() :].strip()
    if after:  # a closing sentence after the block: kept as prose, the block still counts
        prose = f"{prose}\n\n{after}" if prose else after
        warnings.append(f"kept the text after the {last.group(1)} block as prose")
    kind = last.group(1)
    if kind == "compose-handoff":
        return prose, HandoffBlock(), warnings
    try:
        data = yaml.safe_load(last.group(2))
        block = QuestionBlock.model_validate(data)
    except (yaml.YAMLError, ValidationError) as exc:
        return text, None, [f"ignored malformed {kind} block: {_first_line(exc)}"]
    if block.select != "text" and not block.options:  # nothing to choose: asked in words
        warnings.append(f"a {block.select} question with no options is asked as text")
        block.select = "text"
        block.recommended = []
    stray = [r for r in block.recommended if r not in block.options]
    if stray:
        block.recommended = [r for r in block.recommended if r in block.options]
        warnings.append(f"dropped recommended entries that are not options: {stray}")
    if block.select == "single" and len(block.recommended) > 1:
        warnings.append(f"kept only the first recommended option: {block.recommended[1:]}")
        block.recommended = block.recommended[:1]
    return prose, block, warnings


def _first_line(exc: Exception) -> str:
    return (str(exc).strip().splitlines() or [type(exc).__name__])[0]
