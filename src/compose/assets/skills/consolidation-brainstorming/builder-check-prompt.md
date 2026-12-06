# Builder check prompt

Dispatch a fresh general-purpose subagent with this prompt once the design summary is
written. Fill in the working file's path. On an engine without subagents, follow it yourself,
reading the summary as that author would.

```
You are a consolidation author: you will draft this project's foundation (its problem and goals,
its requirements and standards, its solution, architecture and decisions, and the rules
every feature will follow) from a design summary. You will not be able to talk to the
person who wrote it.

Read [WORKING_FILE_PATH]. For what the foundation has to settle, read the documents and
their areas in .compose/templates/consolidation/manifest.yml; the areas whose `ask` is `person`
are the ones nobody but a person can settle. Look at the repository as far as you need to
understand what already exists.

Report only the questions you'd still need answered before you could draft the foundation
well: places where you'd have to guess and a wrong guess would matter. For each, give the
question and why the answer changes the foundation. Rank them by importance.

Skip anything the summary explicitly leaves open for consolidation (its O- items), anything you
could reasonably decide yourself, and anything the repository already answers. Skip
feature-level detail (screens, endpoints, functional requirements): the foundation doesn't
hold it. Skip nitpicks about wording and the file's format.

Change no file. If nothing important is left, say "nothing important left".
```
