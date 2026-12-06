---
name: consolidation-api-contracts
description: Write or revise the API conventions (.consolidation/contracts/api.md) - callers, authentication, conventions, errors and versioning - inferred from route handlers or an existing OpenAPI or GraphQL contract, named in the optional spec field. Feature endpoints come from each feature's plan. Use when the project exposes an API, or when /consolidation reaches the technical stage.
argument-hint: "[focus, existing spec path, or extra sources]"
---

# API conventions

Focus, an existing spec, or extra sources from the user:

```text
$ARGUMENTS
```

This document sets the rules every interface of the application follows: who calls it, how
callers authenticate, the shape of resources and URLs, the error format and how contracts
change. It lists no feature endpoints: each feature's plan (`compose-plan`) defines its own
contracts following these conventions. When the application already has a published API that
features must keep, the front matter `spec:` names its machine-readable contract.

## Steps

1. **Read before asking.**
   - The shipped manifest `.compose/templates/consolidation/manifest.yml`, for the document's
     `template`, `required_sections` and `depends_on`.
   - `.consolidation/notes.md`: act on items tagged `[for: consolidation-api-contracts]`, then remove
     them.
   - The `depends_on` documents: `.consolidation/solution/architecture.md` (components, clients,
     trust boundaries) and `.consolidation/goal/requirements.md` (security and performance NFRs,
     constraints, standards). Also `.consolidation/data/data-model.md` when it exists, for
     identifier and timestamp rules.
   - The document's front matter `sources` and anything in the arguments.
   - **The repo.** Look for an existing spec (`openapi.*`, `swagger.*`, `*.graphql`,
     `schema.gql`, AsyncAPI files) and for route handlers, middleware, error handlers and
     request/response models. Code is the truth about the conventions in use today.
2. **Create the file if needed.** If `.consolidation/contracts/api.md` doesn't exist, copy
   `.compose/templates/consolidation/contracts/api.md` there. Keep `status: draft` and save early.
3. **Settle `spec:`**. It is optional; leave it empty (`""`) unless a published contract
   already exists.
   - **A spec exists in the repo**: set `spec:` to its path relative to the repo root. Don't
     copy it; one source of truth.
   - **A spec exists outside the repo** (a URL or a supplied file): copy it into
     `.consolidation/contracts/` and set `spec:` to the copy (for example `contracts/openapi.yaml`).
     Add the origin to `sources`.
   - **No spec**: leave `spec:` empty. Never create a spec stub and never invent endpoints.
   - A spec you name must exist and be well-formed: valid YAML or JSON with an `openapi` key,
     or a GraphQL schema with at least one type.
4. **Draft api.md.** Infer each section from the spec and the code when they exist.
   - **Overview**: callers, style (REST, GraphQL, gRPC, events, CLI), base URL per
     environment, and a pointer to the spec when there is one.
   - **Authentication**: how callers prove who they are, what scopes or roles exist, and how
     permissions are checked. Tie it to the security NFRs and the architecture's trust
     boundaries.
   - **Conventions**: naming, resource and URL shape, pagination, filtering, idempotency,
     rate limits, timestamps and IDs. Write each as a rule a feature plan can follow.
   - **Errors**: one error format, the status codes or error types used, and the common
     cases.
   - **Versioning**: what counts as a breaking change (removing or renaming a field or
     operation, tightening validation, changing a type or meaning), how versions are
     expressed (URL, header, schema evolution), how deprecations are announced and how long
     old versions live.
5. **Check consistency** and show the user: places where the code or spec breaks the
   conventions, and NFRs (security, performance) no convention covers. If sources list
   feature endpoints, don't copy them here: note them in `.consolidation/notes.md` under
   `## Feature ideas` for `compose-specify`.
6. **Ask only about the gaps** that remain. Never re-ask what the documents, spec or code
   already answer.
7. **Finish** (see below).

## Not applicable

Propose N/A when the project has no API surface: nothing calls it over a network or
messaging boundary, and nothing it exposes is meant for other programs (for example, a
desktop tool with no integrations, or a static site). State the evidence, such as "no route
handlers, no spec, no integration requirements". A library's public interface or a CLI is not
normally an API here; ask the user. Only on the user's agreement set `status: n/a` and a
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
section it belongs to,
and propose any N/A only as a note. Never set `status: complete` or `n/a`, and never write
`reviewed` hashes. Return the draft and its list of gaps: `/consolidation` turns them into
questions for a person.

**Areas.** The manifest lists this document's `areas`, each with an `ask` rule (the
project's `.consolidation/config.yml` may change one). Return your gaps keyed by area id
(`<document path>#<area id>`), at most one per area, and none for an area you could fill.
A `default` area is always filled: when nothing states it and nothing supports an
inference, say so in plain words ("No availability target is set.") and add the practice a
builder should follow, inventing nothing. Leave a `[TBD — …]` note only in a `person` area
whose `stated` test in the manifest is not met. When `/consolidation` passes this document's
coverage entries, keep the text of every `settled` and `inferred` area as it is and work
only on the rest.

## Finish

- Remove every placeholder (`[TBD…]`, `[To be determined…]` and the bracketed prompts) from
  the sections you filled.
- Notable choices (REST vs GraphQL, the versioning scheme, the auth model) deserve an ADR:
  record one with the `consolidation-decision` skill, or tell the user.
- If you changed another document that is already `complete` (for example, the architecture
  for a missing gateway), leave its `status` and `reviewed` alone and tell the user which
  documents you touched.
- **When `/consolidation` called you**: don't mark anything complete. Return the draft and the list
  of open gaps.
- **When run directly**: show a short summary and the open gaps, and ask the user to confirm.
  On a clear yes, set `status: complete` and write `reviewed.hash` (this document's body hash)
  and `reviewed.deps` (the body hash of each `depends_on` document). A body hash is the output
  of the manifest's `hash_command` with `FILE` replaced by the quoted path; never compute it
  any other way. Then suggest `/consolidation` to continue.

## Rules

- The test of a rule: two people building different features from it would do the same
  thing. Sharpen any rule that fails it, or ask. A rule that would fit any project is
  filler.
- Conventions, not endpoints. Feature endpoints come from each feature's plan.
- Never put real credentials, tokens or keys in examples; use obvious stand-ins.
- Don't change an existing spec in the repo: other code may depend on it.
- Talk about the API, not about files or front matter.
