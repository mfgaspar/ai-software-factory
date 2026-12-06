---
name: consolidation-conventions
description: Write or revise the engineering conventions (.consolidation/engineering/conventions.md) - the repository layout, the patterns to follow with a real file as each example, the patterns to avoid, and naming and style - inferred from the code and its lint and format configuration. Use when /consolidation reaches the engineering stage.
argument-hint: "[focus or extra sources]"
---

# Engineering conventions

Focus or extra sources from the user:

```text
$ARGUMENTS
```

An agent copies what it sees. This document points it at the right things to copy: where each
kind of code goes, the patterns the project follows with a real file as the example, and what
not to do.

## Steps

1. **Read before asking.**
   - The shipped manifest `.compose/templates/consolidation/manifest.yml`, for the document's
     `template`, `required_sections`, `depends_on` and `areas`.
   - `.consolidation/notes.md`: act on items tagged `[for: consolidation-conventions]`, then remove them.
   - The `depends_on` documents: `.consolidation/goal/requirements.md`, `.consolidation/solution/architecture.md`.
   - The document's front matter `sources` and anything in the arguments.
   - **The repo.** The folder tree, a few representative modules of each kind, the lint,
     format and type-check configuration, contributor guides, and review comments or commit history that
     show a rule being enforced.
2. **Create the file if needed.** If `.consolidation/engineering/conventions.md` doesn't exist, copy
   `.compose/templates/consolidation/engineering/conventions.md` there, then fill its sections. Keep
   `status: draft` and save a rough draft early.
3. **Draft each section.**
   - **Repository layout**: each top-level folder and what it holds, then where a new module,
     test, migration or document goes.
   - **Patterns to follow**: each pattern in one line (how errors are raised, how a command is
     added, how data access is done), with the path of one real file that shows it. A
     pattern needs at least two places in the code that follow it.
   - **Patterns to avoid**: what new code must not do and what to do instead, each from a source,
     a lint rule or a consistent absence in the code.
   - **Naming and style**: naming rules, the formatter, linter and type checker in use with their
     commands, and the rules they don't enforce.
4. **Check it against the repo.** Every path, command and name you wrote exists as written.
   Read files to check; run nothing that installs, deletes, releases or touches a shared
   system.
5. **Ask only about the gaps** that remain. Never re-ask what the documents, sources or repo
   already answer.
6. **Finish** (see below).

## Not applicable

Propose N/A only when the project has no code. State the evidence. Only on the user's agreement set `status: n/a` and a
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

- Describe the code as it is. Don't prescribe a pattern the code doesn't follow.
- Every pattern cites a real path; check that the file exists.
- With no code yet, write the conventions the stack's established practice gives, marked as
  inferred.
- Don't repeat a standard from the requirements document: cite its id.
- This document holds rules for every feature. A single feature's details belong in that
  feature's specification and plan.
- Talk about the project, not about files or front matter.
