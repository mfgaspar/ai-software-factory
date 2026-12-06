---
name: consolidation-guardrails
description: Write or revise the agent guardrails (.consolidation/engineering/agent-guardrails.md) - what an AI agent may do alone, what needs a person's approval, protected paths, run limits and review - inferred from agent configuration, CI and sources. Use when /consolidation reaches the engineering stage.
argument-hint: "[focus or extra sources]"
---

# Agent guardrails

Focus or extra sources from the user:

```text
$ARGUMENTS
```

An agent with no stated limits sets its own. This document says what an agent may change and run
alone, what needs a person first, and what it must never touch, so every run works inside the
same boundary.

## Steps

1. **Read before asking.**
   - The shipped manifest `.compose/templates/consolidation/manifest.yml`, for the document's
     `template`, `required_sections`, `depends_on` and `areas`.
   - `.consolidation/notes.md`: act on items tagged `[for: consolidation-guardrails]`, then remove them.
   - The `depends_on` documents: `.consolidation/goal/requirements.md`.
   - The document's front matter `sources` and anything in the arguments.
   - **The repo.** Agent instruction and settings files (permission lists, hooks), workflow
     limits, code-owner and branch-protection files, CI rules that block a merge, and generated or
     vendored folders that must not be edited by hand.
2. **Create the file if needed.** If `.consolidation/engineering/agent-guardrails.md` doesn't exist, copy
   `.compose/templates/consolidation/engineering/agent-guardrails.md` there, then fill its sections. Keep
   `status: draft` and save a rough draft early.
3. **Draft each section.**
   - **What an agent may do alone**: the kinds of change and the commands an agent may make and
     run without asking (edit code and tests in the feature's scope, run the test and lint
     commands).
   - **What needs a person**: each kind of change that needs approval first, and who gives it.
     The usual candidates are a new dependency, a schema or data migration, a change to
     authentication or permissions, anything touching secrets, a public API change, a
     release, and deleting data. List one only when a source or the project's configuration
     supports it; the rest is the `approval` gap.
   - **Protected paths**: files and folders an agent must not change, with the reason: generated
     code, vendored code, lock files changed only by their tool, secrets, CI and release
     configuration.
   - **Limits**: the cost, time and change-size limits of a run as the workflows set them, and
     what an agent may call outside the repository.
   - **Review**: who or what reviews an agent's change before it is merged.
4. **Check it against the repo.** Every path, command and name you wrote exists as written.
   Read files to check; run nothing that installs, deletes, releases or touches a shared
   system.
5. **Ask only about the gaps** that remain. Never re-ask what the documents, sources or repo
   already answer.
6. **Finish** (see below).

## Not applicable

Propose N/A only when no AI agent will work on the project. State the evidence. Only on the user's agreement set `status: n/a` and a
`reason:`. Never decide N/A alone.

## Questions

Ask a person only what a person must answer: their intent and priorities, facts only they
hold (real users, numbers, deadlines, owners), a trade-off the material leaves open that is
theirs to own, a conflict the sources can't settle, and confirmations. Anything you can work
out from the sources, the code, the other `.consolidation/` documents, earlier answers or
established practice, decide yourself: write it, mark it as inferred with where it came
from, and name it in your summary so the person can correct it. `/consolidation` sets this out in
**Ask a person only what needs a person**.

## Unattended

`/consolidation` runs this skill unattended in its `auto`, `draft` and `apply` phases, and passes
`auto`. Work the same way whenever `COMPOSE_RUN_ID` is set or no person is present. Ask
nothing. Draft from the sources, the code and the other documents, drafts included. Fill
what you can work out yourself (see **Questions**), marked as inferred, and leave a
`[TBD — <what's missing or conflicting>]` note only for what a person must answer, in the
section it belongs to, and propose any N/A only as a note. Never set `status: complete` or
`n/a`, and never write `reviewed` hashes. Return the draft and its list of gaps: `/consolidation`
turns them into questions for a person.

**Areas.** The manifest lists this document's `areas`, each with an `ask` rule (the
project's `.consolidation/config.yml` may change one). Return your gaps keyed by area id
(`<document path>#<area id>`), at most one per area, and none for an area you could fill.
A `default` area is always filled: when nothing states it and nothing supports an
inference, say so in plain words ("No release process is defined.") and add the practice a
builder should follow, inventing nothing. Leave a `[TBD — …]` note only in a `person` area
whose `stated` test in the manifest is not met. When `/consolidation` passes this document's
coverage entries, keep the text of every `settled` and `inferred` area as it is and work
only on the rest.

## Finish

- Remove every placeholder (`[TBD…]`, `[To be determined…]` and the bracketed prompts) from
  the sections you filled.
- A notable choice deserves an ADR: record one with the `consolidation-decision` skill, or tell
  the user.
- If you changed another document that is already `complete`, leave its `status` and
  `reviewed` alone and tell the user which documents you touched.
- **When `/consolidation` called you**: don't mark anything complete. Return the draft and the list
  of open gaps.
- **When run directly**: show a short summary and the open gaps, and ask the user to confirm.
  On a clear yes, set `status: complete` and write `reviewed.hash` (this document's body hash)
  and `reviewed.deps` (the body hash of each `depends_on` document). A body hash is the output
  of the manifest's `hash_command` with `FILE` replaced by the quoted path; never compute it
  any other way. Then suggest `/consolidation` to continue.

## Rules

- Write a limit or an approver only as configuration or a source gives it. Invent none.
- When nothing says what needs approval, leave the gap: this is a person's call.
- Never loosen a rule that the project's agent configuration already sets.
- This document holds rules for every feature. A single feature's details belong in that
  feature's specification and plan.
- Talk about the project, not about files or front matter.
