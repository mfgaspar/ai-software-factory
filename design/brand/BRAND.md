# Stedra brand and messaging system

Brand identity for the product in this repository: the compose engine, its skills and
workflows, and the Compose Build desktop/web app.

Colors here are the shipped product tokens from `app/src/styles/tokens.css`, not an
invented palette. Claims here are limited to capabilities documented in
[README.md](../../README.md), [docs/app.md](../../docs/app.md) and
[docs/workflow-reference.md](../../docs/workflow-reference.md).

---

## 1. Brand core and positioning

- **Name:** Stedra
- **Category:** spec-driven software factory for coding engines
- **Core promise:** Stedra turns a described feature into specified, planned, broken-down and
  implemented work on its own branch and worktree — inside committed project guidance, with
  every step, cost and changed file on the record.
- **What it actually is:** an engine (`compose build`) that chains agent skills with shell
  steps, review gates, question steps, loops, branches and hooks; plus an app for teams who
  drive it without the CLI.

**Brand pillars, each tied to a shipped capability**

| Pillar | What backs it in the product |
| --- | --- |
| Grounded in intention | The Intention Foundation Grill is one shared, resumable agent conversation per project that incrementally writes `.intention/` guidance; builds run inside that committed guidance. |
| Steady throughput | One worktree and branch per feature; runs on different features execute in parallel; one store serves many repos. |
| Verified outcomes | Review gates, question steps and plan review pause a run for a human; gate reviews link the reviewed documents and changed files. |
| Full traceability | Every message, tool call and result is recorded per step with hooks nested; cost, tokens and changed files roll up per step, run, feature, repo, day or user; optional OpenTelemetry export, one trace per run. |
| Engine-neutral | The same skills and workflows run on Claude Code or GitHub Copilot; the most specific `engine:` setting wins. |

**Explicitly not claimed:** no native mobile client, no visual workflow builder (Visual
Builder is disabled), and the test execution matrix on completed items is still a
placeholder with sample scores. Keep marketing copy off these.

---

## 2. Taglines and headlines

- **Primary tagline:** From intention to merged work.
- **Alternatives:**
  - Specified, planned, built — on the record.
  - A software factory with gates.
  - Every step accounted for.
- **Hero headline:** Describe the feature. Get specified, planned and implemented work.
- **Hero subheadline:** Stedra runs your coding engine through a workflow — specify, plan,
  break down, implement — on its own branch and worktree, pausing at the gates you set, with
  every tool call, cost and changed file recorded.

---

## 3. Messaging by audience

- **Engineering leaders.** You get agent delivery you can audit. Each work item carries its
  run history, per-step cost and token counts, the diff it produced, and who approved which
  gate. Roles and project membership control who can act, and the audit log exports to CSV.
- **Platform and tooling teams.** Workflows are YAML, versioned in the repo and validated by
  the server before publishing. `automated`, `quick`, `full-cycle` and `bugfix` ship built in;
  write your own with shell steps, loops, branches and hooks. One store registers many repos.
- **Developers.** Your project guidance leads. Define intention once in `.intention/`, then
  describe a feature in a sentence and review the plan before implementation. Work lands on
  its own branch in its own worktree, so parallel features never collide with yours.
- **Product teams.** Discuss an idea in a chat before it becomes a work item, attach files
  for context, confirm the proposal, then watch the queue tell you what needs you and how
  long it has waited.

---

## 4. Short-form copy

- **One-liner:** Stedra is a spec-driven software factory — it runs Claude Code or Copilot
  through gated workflows and records every step, cost and change.
- **Launch post:** Agent coding is fast until you have to account for it. Stedra treats
  delivery as a factory line: project intention committed to the repo, a workflow that
  specifies, plans, breaks down and implements, human gates where they matter, and a full
  record of every tool call, cost and changed file. One branch and worktree per feature, so
  features run in parallel without stepping on each other.
- **Cold intro:** We're building Stedra, a spec-driven software factory that runs coding
  agents through reviewable workflows and keeps the cost, change and audit trail teams need.

---

## 5. Voice

Calm, direct, technical. Name the mechanism rather than the magic: *review gate*, *worktree*,
*step*, *run*, *work item*, *Grill*. No hype, no "autonomous", no promise of hands-off
shipping — the product's own design puts a human at the gate.

Use the product's vocabulary consistently: **work item**, **run**, **step**, **gate**,
**Intention Foundation** (the conversation is the **Grill**), **engine**, **workflow**.

---

## 6. Color

Taken verbatim from `app/src/styles/tokens.css`. Use the tokens, not the hex values, in any
product surface.

### Core (light)

| Role | Token | Value |
| --- | --- | --- |
| Primary dark / primary text and fill | `--ink` | `#0e0e14` |
| Page surface | `--paper` | `#f7f6f1` |
| Surface hover | `--paper-2` | `#efede6` |
| Cards, panels, inputs | `--card` | `#ffffff` |
| Secondary text | `--muted` | `#0e0e149e` |
| Text on dark fills | `--inverse` | `#ffffff` |
| Hairline | `--line` | `rgba(14, 14, 20, 0.12)` |
| Control edge | `--control-edge` | `rgba(14, 14, 20, 0.55)` |
| Dark canvas (terminals, code only) | `--canvas` | `#06111f` |

### Brand

| Role | Token | Value |
| --- | --- | --- |
| Logo / stable mark | `--brand-mark` | `#0e0e14` |
| Brand accent (warm red) | `--brand-accent` | `#c13a17` |
| Foreground on brand colors | `--brand-inverse` | `#ffffff` |

These three do **not** invert in dark mode.

### Status

| Role | Token | Value |
| --- | --- | --- |
| Critical fill | `--critical` | `#c63224` |
| Critical surface / ink | `--critical-surface` / `--critical-ink` | `#f7e7e3` / `#a3291c` |
| Info tint / ink | `--info-tint` / `--info-ink` | `#4b7bbf24` / `#2b5288` |
| Positive tint / ink | `--positive-tint` / `--positive-ink` | `#2e8b5724` / `#1d6340` |
| Attention tint / ink | `--attention-tint` / `--attention-ink` | `#d4920a29` / `#7a4d00` |
| Neutral tint | `--neutral-tint` | `#0e0e140f` |

### Dark palette

`--paper` `#101820`, `--paper-2` `#1b2631`, `--card` `#17212b`, `--ink` `#e7edf3`,
`--critical` `#ef6c60`. Full set under `:root[data-theme='dark']`.

### Usage rules

1. **Ink carries the brand; accent punctuates it.** Warm red `#c13a17` is for the mark and
   the wordmark badge. Aim for roughly 80/20 ink to accent in any composition.
2. **Never let brand red stand in for status red.** `--critical` `#c63224` means errors and
   destructive actions. Brand red is close in hue, so never place them adjacent, and never
   use brand red as a focus ring, active-nav or emphasis color — red is reserved.
3. **No gradients, no elevation shadows.** The system builds hierarchy from `--line` and
   `--line-strong`; brand material should match.
4. **`--canvas` is for terminal and code surfaces only.** It is not a marketing background
   and not the page background. For dark brand material, use `--paper` dark (`#101820`).
5. **Status tints keep their meaning.** Don't recolor positive green or attention amber for
   decoration.

### Type

`--font-archivo` (Archivo) for prose, headings and the wordmark. `--font-jetbrains`
(JetBrains Mono) for labels, metadata, code, CLI snippets and tabular figures — use it for
any `compose` command shown in brand material.

---

## 7. Logo

Files in this directory:

| File | Use |
| --- | --- |
| `stedra-mark.svg` | Symbol only — app icon, favicon, avatar. 256×256 box. |
| `stedra-mark-inverse.svg` | Symbol for dark surfaces (white + `--critical` dark `#ef6c60`). |
| `stedra-lockup-horizontal.svg` | Default lockup: mark + wordmark, top bar and headers. |
| `stedra-lockup-vertical.svg` | Stacked lockup for square and centered placements. |
| `stedra-icon-cutout.svg` | Node-chain icon with wordmark. Background-independent; **prefer this one**. |
| `stedra-icon.svg` | Same icon, knockouts filled with `--paper` `#f7f6f1`. Light paper surfaces only. |
| `stedra-icon-inverse.svg` | Same icon for dark surfaces; knockouts filled with dark `--paper` `#101820`. |

**Construction.** A pointy-top hexagon drawn as four frame segments — two ink brackets and
two warm-red segments in 180° rotational symmetry — around an angular `S` built from two runs
that meet at a center node. The upper run is ink, the lower run is accent: the handoff from
specification to delivery. Three hexagonal nodes sit on the vertical axis at the top apex,
the center and the bottom apex, reading as steps on a pipeline. Every segment is on the same
geometry, so the mark holds together at icon sizes.

**Rules.**
- Clear space on all sides: the height of one node hexagon (36 units in the 256 box).
- Minimum size: 24 px for the symbol, 120 px wide for the horizontal lockup.
- The mark does not rotate, stretch, gain a gradient, or sit inside a container shape other
  than the app tile.
- Two colors only: `--brand-mark` and `--brand-accent`. One-color use is solid
  `--brand-mark`, or `--brand-inverse` on dark.

**The node-chain icon.** The `stedra-icon-*.svg` files are a separate, more detailed
treatment: a heavier two-stroke `S` with a translucent ghost frame behind it, and a chain of
five accent nodes threading through it. It was drawn in Affinity, so the gaps in the strokes
were cut with opaque rectangles rather than real cutouts. In `stedra-icon-cutout.svg` those
rectangles are converted to SVG masks, which is why only that file can sit on any background;
the other two are locked to the surface color named in the table. The masks are applied per
cluster, not document-wide, because the accent nodes paint after the knockouts and a single
mask would punch holes in them too.

Its wordmark is set in Ethnocentric, which is neither `--font-archivo` nor
`--font-jetbrains`. Either outline it or reset it in Archivo before shipping.

**Wordmark note.** The lockups set STEDRA as live text in Archivo. That is correct in the app
and on the web, where Archivo loads; convert the text to outlines before sending the lockups
to print or to third parties.

**Relationship to the existing asset.** `docs/assets/logo.svg` is the current CB AUTO tile and
uses `#0f172a`/`#f8fafc`, which predate the token system. The shipped in-app lockup is the
text-and-tag treatment described in `design/DESIGN.md`: the bold product name with the warm-red
**Automate** badge, where the badge stays decorative so the link's accessible name remains
"Compose Build". Adopting Stedra means replacing both; until then, the Stedra files here are
brand material, not shipped UI.
