"""Question and handoff blocks at the end of an agent reply."""

from __future__ import annotations

from compose.session.blocks import HandoffBlock, QuestionBlock, parse_reply

SINGLE = """```compose-question
select: single
prompt: Which database?
options: [a, b, c]
recommended: [b]
```"""


def test_single_choice_block_parses() -> None:
    prose, block, warnings = parse_reply(SINGLE)
    assert prose == "" and warnings == []
    assert block == QuestionBlock(
        select="single", prompt="Which database?", options=["a", "b", "c"], recommended=["b"]
    )
    assert block.allow_other is True and block.details == []


def test_multiple_choice_block_parses() -> None:
    text = "```compose-question\nselect: multiple\nprompt: Which?\noptions: [x, y]\n"
    text += "details: [one, two]\nallow_other: false\n```"
    _, block, _ = parse_reply(text)
    assert isinstance(block, QuestionBlock)
    assert block.select == "multiple" and block.details == ["one", "two"]
    assert block.allow_other is False


def test_text_block_without_options() -> None:
    _, block, _ = parse_reply("```compose-question\nselect: text\nprompt: Name it?\n```")
    assert isinstance(block, QuestionBlock)
    assert block.select == "text" and block.options == []


def test_prose_before_block_is_kept() -> None:
    prose, block, _ = parse_reply("Let me ask.\n\n" + SINGLE + "\n")
    assert prose == "Let me ask."
    assert isinstance(block, QuestionBlock)


def test_malformed_block_falls_back_to_prose() -> None:
    text = "Hmm.\n```compose-question\nselect: [unclosed\n```"
    prose, block, warnings = parse_reply(text)
    assert block is None and prose == text
    assert len(warnings) == 1


def test_invalid_fields_fall_back_to_prose() -> None:
    text = "```compose-question\nselect: dropdown\nprompt: x\n```"
    prose, block, warnings = parse_reply(text)
    assert block is None and prose == text and len(warnings) == 1


def test_recommended_not_in_options_is_dropped() -> None:
    text = (
        "```compose-question\nselect: single\nprompt: p\noptions: [a, b]\nrecommended: [b, z]\n```"
    )
    _, block, warnings = parse_reply(text)
    assert isinstance(block, QuestionBlock)
    assert block.recommended == ["b"]
    assert len(warnings) == 1


def test_only_last_block_counts() -> None:
    first = "```compose-question\nselect: text\nprompt: first\n```"
    text = f"{first}\nand then\n```compose-handoff\n```"
    prose, block, _ = parse_reply(text)
    assert isinstance(block, HandoffBlock)
    assert prose == f"{first}\nand then"
    # a trailing ordinary fence hides the earlier question block
    plain = f"{first}\n```python\nx = 1\n```"
    assert parse_reply(plain) == (plain, None, [])


def test_text_without_blocks_is_plain_prose() -> None:
    assert parse_reply("Just talking.") == ("Just talking.", None, [])


def test_text_after_the_block_is_kept_and_the_block_still_counts() -> None:
    prose, block, warnings = parse_reply("Ready.\n\n```compose-handoff\n```\n\nOver to you!\n")
    assert isinstance(block, HandoffBlock)
    assert prose == "Ready.\n\nOver to you!"
    assert len(warnings) == 1
    prose, block, _ = parse_reply(SINGLE + "\nTake your time.")
    assert isinstance(block, QuestionBlock) and prose == "Take your time."


def test_single_choice_keeps_only_its_first_recommended_option() -> None:
    text = (
        "```compose-question\nselect: single\nprompt: p\noptions: [a, b, c]\n"
        "recommended: [c, a]\n```"
    )
    _, block, warnings = parse_reply(text)
    assert isinstance(block, QuestionBlock)
    assert block.recommended == ["c"] and len(warnings) == 1


def test_a_choice_with_no_options_is_asked_in_words() -> None:
    for select in ("single", "multiple"):
        text = f"```compose-question\nselect: {select}\nprompt: p\nallow_other: false\n```"
        _, block, warnings = parse_reply(text)
        assert isinstance(block, QuestionBlock)
        assert block.select == "text" and len(warnings) == 1
