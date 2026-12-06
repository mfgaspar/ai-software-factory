---
name: consolidation-ai-behaviour
description: Write or revise the AI behaviour document (.consolidation/product/ai-behaviour.md) - where the application calls a model, the models and prompts, how output is evaluated, and the limits and fallbacks - inferred from the code and sources. Use when /consolidation reaches the product stage and the application itself uses models.
argument-hint: "[focus or extra sources]"
---

# AI behaviour

Focus or extra sources from the user:

```text
$ARGUMENTS
```

Where the product itself calls a model, its behaviour can't be read off the code. This document
says where models are used, how their output is judged, and what happens when they are wrong, so
every feature that adds a model call follows the same rules.

## Steps

1. **Read before asking.**
   - The shipped manifest `.compose/templates/consolidation/manifest.yml`, for the document's
     `template`, `required_sections`, `depends_on` and `areas`.
   - `.consolidation/notes.md`: act on items tagged `[for: consolidation-ai-behaviour]`, then remove them.
   - The `depends_on` documents: `.consolidation/product/prd.md`, `.consolidation/solution/architecture.md`.
   - The document's front matter `sources` and anything in the arguments.
   - **The repo.** Model client code and SDK dependencies, prompt files and templates, model names in
     configuration, evaluation scripts and data sets, and any cost or rate limits in the
     code.
2. **Create the file if needed.** If `.consolidation/product/ai-behaviour.md` doesn't exist, copy
   `.compose/templates/consolidation/product/ai-behaviour.md` there, then fill its sections. Keep
   `status: draft` and save a rough draft early.
3. **Draft each section.**
   - **Where models are used**: each use, what the model is asked, and what depends on the answer
     (shown to a user, stored, or acted on).
   - **Models and prompts**: the models in use and why, where prompts are kept, and how a prompt
     or model change is reviewed and released.
   - **Evaluation**: the evaluation sets, what is measured, the pass mark, and when it runs
     (before merge, before release). When none exists, say so plainly and state what a new
     model call must be checked against.
   - **Limits and fallbacks**: cost and latency limits, what the model must never output or do,
     how untrusted input is kept from steering it, and the fallback when it fails or is
     unsure.
4. **Check it against the repo.** Every path, command and name you wrote exists as written.
   Read files to check; run nothing that installs, deletes, releases or touches a shared
   system.
5. **Ask only about the gaps** that remain. Never re-ask what the documents, sources or repo
   already answer.
6. **Finish** (see below).

## Not applicable

Propose N/A when the application itself calls no model. Using AI tools to build it doesn't
count. State the evidence. Only on the user's agreement set `status: n/a` and a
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

- This is about the product's own model calls, not about the agents that build it: those are in
  the agent guardrails.
- Name models and limits only as the code or a source gives them. Invent no pass mark.
- No prompt text is copied in full: point to the file.
- This document holds rules for every feature. A single feature's details belong in that
  feature's specification and plan.
- Talk about the project, not about files or front matter.
