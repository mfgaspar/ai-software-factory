---
name: consolidation-delivery
description: Write or revise the delivery and operations document (.consolidation/ops/delivery.md) - branching and review, build and release, rollback, observability conventions, and alerts with a runbook - inferred from CI, release configuration and the code. Use when /consolidation reaches the engineering stage and delivery is included.
argument-hint: "[focus, environments or extra sources]"
---

# Delivery and operations

Focus or extra sources from the user:

```text
$ARGUMENTS
```

A change isn't finished when it merges. This document says how it is released, how it is rolled
back, and how the running application is watched, so every feature ships and reports the same
way.

## Steps

1. **Read before asking.**
   - The shipped manifest `.compose/templates/consolidation/manifest.yml`, for the document's
     `template`, `required_sections`, `depends_on` and `areas`.
   - `.consolidation/notes.md`: act on items tagged `[for: consolidation-delivery]`, then remove them.
   - The `depends_on` documents: `.consolidation/solution/architecture.md`, `.consolidation/ops/setup-guide.md`.
   - The document's front matter `sources` and anything in the arguments.
   - **The repo.** CI and release workflows, branch protection notes in contributor guides, version files and
     changelogs, deployment and infrastructure files, logging and metrics set-up in the
     code, and alert definitions.
2. **Create the file if needed.** If `.consolidation/ops/delivery.md` doesn't exist, copy
   `.compose/templates/consolidation/ops/delivery.md` there, then fill its sections. Keep
   `status: draft` and save a rough draft early.
3. **Draft each section.**
   - **Branching and review**: the branch model, naming, how a change is merged, and who reviews.
   - **Build and release**: how a version is built and numbered, and the steps that release it to
     each environment, as the release workflow has them.
   - **Rollback**: how a release is undone and what happens to schema or data changes made by it.
   - **Observability**: what every component logs, the log format and levels, the metrics and
     traces it emits, and what must never be logged.
   - **Alerts and runbook**: each alert, who receives it, and the first steps. When none is
     defined, say so plainly.
4. **Check it against the repo.** Every path, command and name you wrote exists as written.
   Read files to check; run nothing that installs, deletes, releases or touches a shared
   system.
5. **Ask only about the gaps** that remain. Never re-ask what the documents, sources or repo
   already answer.
6. **Finish** (see below).

## Not applicable

Propose N/A when the project is never released or run as a service or package (a document-only
project). State the evidence. Only on the user's agreement set `status: n/a` and a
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

- Take the steps from the workflows, not from memory, and check each command exists.
- Run nothing that releases, deploys or changes a shared system.
- Invent no alert or on-call owner.
- This document holds rules for every feature. A single feature's details belong in that
  feature's specification and plan.
- Talk about the project, not about files or front matter.
