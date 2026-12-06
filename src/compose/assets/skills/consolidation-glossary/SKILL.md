---
name: consolidation-glossary
description: Write or revise the glossary (.consolidation/goal/glossary.md) - the domain terms, one name and one meaning each, and the synonyms to avoid - drawn from the sources, the other documents and the names the code already uses. Use when /consolidation reaches the goal stage and the glossary is included.
argument-hint: "[focus, terms to add or extra sources]"
---

# Glossary

Focus or extra sources from the user:

```text
$ARGUMENTS
```

Three names for one thing is how features drift apart. The glossary gives each thing in the
domain one name and one meaning, so every feature, test and document says the same word.

## Steps

1. **Read before asking.**
   - The shipped manifest `.compose/templates/consolidation/manifest.yml`, for the document's
     `template`, `required_sections`, `depends_on` and `areas`.
   - `.consolidation/notes.md`: act on items tagged `[for: consolidation-glossary]`, then remove them.
   - The `depends_on` documents: `.consolidation/goal/problem.md`.
   - The document's front matter `sources` and anything in the arguments.
   - **The repo.** The names the code already uses: models, tables, modules, API resources, UI labels and the
     README. When the code and the sources disagree on a name, the code's name is the one
     in use.
2. **Create the file if needed.** If `.consolidation/goal/glossary.md` doesn't exist, copy
   `.compose/templates/consolidation/goal/glossary.md` there, then fill its sections. Keep
   `status: draft` and save a rough draft early.
3. **Draft each section.**
   - **Terms**: one row per term, in alphabetical order: the name, its meaning in this project in
     one sentence, and the other names for it that must not be used. Include a term only
     when a feature could get it wrong: a domain word, a role, a state, a unit. Leave out
     general programming words.
4. **Check it against the repo.** Every path, command and name you wrote exists as written.
   Read files to check; run nothing that installs, deletes, releases or touches a shared
   system.
5. **Ask only about the gaps** that remain. Never re-ask what the documents, sources or repo
   already answer.
6. **Finish** (see below).

## Not applicable

Propose N/A only when the project has no domain vocabulary of its own (a small utility whose
words are all general ones). State the evidence. Only on the user's agreement set `status: n/a` and a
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

- One thing, one name. When two names are in use, pick the one the code uses and list the other
  as not to be used.
- A meaning is one sentence a new person can apply, not a definition by synonym.
- Don't rename anything in the code or the other documents: report the mismatch.
- This document holds rules for every feature. A single feature's details belong in that
  feature's specification and plan.
- Talk about the project, not about files or front matter.
