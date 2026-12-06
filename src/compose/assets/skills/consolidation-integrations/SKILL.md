---
name: consolidation-integrations
description: Write or revise the integrations document (.consolidation/contracts/integrations.md) - each external system the application calls, its contract and limits, how it is stood in for in tests, and failure handling - inferred from client code, configuration and sources. Use when /consolidation reaches the technical stage and integrations are included.
argument-hint: "[focus, systems or extra sources]"
---

# Integrations

Focus or extra sources from the user:

```text
$ARGUMENTS
```

A feature that calls an outside system needs to know its contract, its limits and what to do
when it is down. Written once here, every feature handles the same system the same way.

## Steps

1. **Read before asking.**
   - The shipped manifest `.compose/templates/consolidation/manifest.yml`, for the document's
     `template`, `required_sections`, `depends_on` and `areas`.
   - `.consolidation/notes.md`: act on items tagged `[for: consolidation-integrations]`, then remove them.
   - The `depends_on` documents: `.consolidation/solution/architecture.md`.
   - The document's front matter `sources` and anything in the arguments.
   - **The repo.** HTTP and SDK clients, their dependencies, base URLs and credentials **by name** in
     configuration, mocks and recorded responses in the tests, and retry or timeout
     settings.
2. **Create the file if needed.** If `.consolidation/contracts/integrations.md` doesn't exist, copy
   `.compose/templates/consolidation/contracts/integrations.md` there, then fill its sections. Keep
   `status: draft` and save a rough draft early.
3. **Draft each section.**
   - **External systems**: one row per system: what it is used for, who owns it, and the
     component that calls it.
   - **Contracts and limits**: the interface and version, how calls are authenticated (the secret
     by name only), rate limits and quotas.
   - **Test environments**: the sandbox, mock or recorded responses used in tests and locally,
     and what must never be called from a test.
   - **Failure handling**: timeouts, retries, idempotency, and what the user sees when the system
     is slow or down. Cite the failure modes in the failures document that cover it.
4. **Check it against the repo.** Every path, command and name you wrote exists as written.
   Read files to check; run nothing that installs, deletes, releases or touches a shared
   system.
5. **Ask only about the gaps** that remain. Never re-ask what the documents, sources or repo
   already answer.
6. **Finish** (see below).

## Not applicable

Propose N/A when the application calls no system outside itself. State the evidence. Only on the user's agreement set `status: n/a` and a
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

- Never write a secret value: the name and where it comes from only.
- A limit or quota is written only as a source or the code gives it.
- The application's own API belongs in the API contracts document, not here.
- This document holds rules for every feature. A single feature's details belong in that
  feature's specification and plan.
- Talk about the project, not about files or front matter.
