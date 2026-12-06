---
name: consolidation-solution
description: Develop a solution approach grounded in the problem, stakeholders and requirements, one that can really be built, run and maintained, and write .consolidation/solution/solution.md plus a first solution summary. Use once the problem is clear, or when the solution needs rethinking.
argument-hint: "[focus or constraint, e.g. 'rethink after Q2 finding']"
---

# Brainstorming the solution

What the user asked for (it may be empty):

```text
$ARGUMENTS
```

You already know how to brainstorming. This skill says what to ground the thinking in, what to
watch for, and when to bring the user in. The aim is an approach clear enough to drive the
architecture. It writes `.consolidation/solution/solution.md` and a first version of
`.consolidation/solution/solution-summary.md`.

## Before you start

1. Read the shipped manifest `.compose/templates/consolidation/manifest.yml` (templates,
   `required_sections`, `depends_on`, `hash_command`) and `.consolidation/notes.md`. Act on items
   tagged `[for: consolidation-solution]`, then remove them.
2. Read `goal/problem.md`, `goal/stakeholders.md`, `goal/requirements.md` and
   `goal/open-questions.md`, the existing solution documents and their `sources`, and any code
   or supplied material that already shows the approach.
3. If the goal documents are missing or still placeholders, go to `consolidation-problem` first. If
   an unresolved open question is `Blocking: yes`, stop: name it and the skill its strategy
   routes to. Solution work waits for it.
4. Copy a missing document's template from `.compose/templates/consolidation/` (the manifest's
   `template` field) and keep `status: draft`.

Ask only about gaps and conflicts; don't re-ask what the documents already settle.

## What to keep in mind

- **It has to become real.** Keep an eye on whether it can be built with reasonable effort by
  the actual team, understood and changed in six months, and deployed, monitored and operated.
  Architecture works out the details; notice early when something is fundamentally
  unbuildable.
- **Consider a genuinely different alternative** before committing, even briefly. You often
  find something simpler.
- **Bring the user in** when two approaches both satisfy the requirements but lead to
  materially different systems (their team, timeline and taste decide), when an edge case the
  requirements didn't foresee appears, or when an assumption is genuinely uncertain. Decide the
  rest yourself.
- **Take the user's instinct seriously.** Help them think it through rather than override it.
- **Exploratory projects.** If open questions say the project is exploratory (nobody yet knows
  what people need), frame the solution as infrastructure for cheap, fast experiments:
  flexibility, quick iteration and instrumentation over optimality.
- **Capture what you notice.** Failure concerns ("if X fails the consequences are severe"),
  hard constraints ("this needs Y always available"), misuse risks. Put them in the solution's
  risks, and leave `[for: consolidation-failure-brainstorming]` or `[for: consolidation-architecture]` items in
  `.consolidation/notes.md` so they aren't lost.

## Writing

Fill the template sections and remove every placeholder (`[TBD…]`, `[To be determined…]`,
other bracketed prompts) from what you fill:

- `solution/solution.md`: the approach a stakeholder can follow and the key design choices in
  it; why it fits, citing the problem's success criteria (and the `G-###` goals, once the
  product brief defines them) it serves and
  the rules (NFR-###, CON-###, STD-###) it meets, and saying how;
  the alternatives and why they lost; risks, assumptions and observations worth tracking.
- `solution/solution-summary.md` (first version, `status: draft`): at most two pages for
  someone who read the problem and asks "so what's the plan?". What we're building; what using
  it is like, concretely enough to picture; how it addresses the problem; the non-obvious
  choices that took real discussion. `consolidation-architecture` extends it later.

Before you return, read it as the person who will design the architecture from it:

- every success criterion and every NFR and constraint is met by name, or listed as a risk;
- each alternative is one someone could reasonably have chosen, and the reason it lost is
  stated against the requirements;
- each assumption could turn out false, and says what breaks if it does;
- nothing in the approach would be just as true of any project.

A genuine fork you settle with the user deserves an ADR: use `consolidation-decision`, or tell the
user one should be recorded. If the project summary in `.consolidation/summary.md` now misses the
solution, add a `[for: consolidation-message]` note.

Keep the language in the project's own domain; software framing only if the project is
software.

**Not applicable.** If a solution document clearly doesn't fit (for example the project only
needs its problem framed), propose N/A with the evidence; on the user's agreement set
`status: n/a` and a `reason:`. Never decide N/A alone.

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

Don't stop for a `Blocking: yes` question, or for goal documents that are still drafts
(step 3 of **Before you start**). Draft on the likeliest answer, state it under the risks
and assumptions, and say what changes if the answer is different. A fork that is the user's
to settle becomes a `[TBD — …]` note naming the options.

## Finish

- **Called by `/consolidation`:** don't mark anything complete. Return the drafts and the open gaps;
  `/consolidation` confirms the stage.
- **Run directly:** show a short summary and ask for confirmation. On a clear yes, set
  `status: complete` on `solution.md` and write `reviewed.hash` (its body hash) and
  `reviewed.deps` (the body hash of each `depends_on` document). Body hash: run the manifest's
  `hash_command` with `FILE` replaced by the quoted path; never compute it any other way. The
  solution summary is confirmed after the architecture, since it depends on it.
- If you edited a document that was already `complete`, leave its `status` and `reviewed` alone
  and tell the user which documents you touched.
- Then suggest `/consolidation` to continue (failure analysis and architecture come next).

## Pitfalls

- **Stopping at the first workable idea.**
- **Designing something nobody can build** with the real team and timeline.
- **Losing observations** because they "belong to another process".
