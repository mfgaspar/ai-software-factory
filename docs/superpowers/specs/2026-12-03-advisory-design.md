# Advisory: what needs you, and a guided way to do it

Design for the desktop and web app (`app/`). Agreed with the user in a brainstorm on
2026-12-03; the calls marked **(Claude's call)** were proposed and not objected to, so check them.

## Why

The app's job is monitoring: open it and see at once where someone has to act. Today that takes
decoding. The projects home shows six status numbers per project before anything says what to do;
the project dashboard shows the same six statuses twice (KPI cards and tabs) with the attention list
in a side panel; rows say things like `waiting · gate`. Only Needs Attention items are listed, so
Buggy, Pending and paused items, which also want someone, are not.

The user wants two things:

1. **Suggested actions based on status.** When an item is Needs Attention, Pending, Buggy or
   Stopped, say in plain words what to do about it.
2. **A guided tour for doing it.** An **Advisory** button that takes you to the item and steps you
   through it: it highlights what to look at and where to click, each with a short reason why.

## Goals

- One list of what *you* can act on now, across every project on the server, in plain words.
- The rest of what's stuck visible but out of the way, saying who it waits on.
- A step-by-step guided tour per situation (gate, questions, failed run, refused start, buggy,
  pending, paused) that points at the real controls and explains why.
- Status information that reads at a glance instead of as a grid of numbers.

## Non-goals

- **No AI advice and no extra workflow steps.** The user explicitly rejected a reviewer step
  before gates, even opt-in. The advice is derived from status alone.
- No new server endpoint for advice. (The app may read existing endpoints differently.)
- No general "tour of the app" for new users; this is "what should I do now?".
- Mobile (web under 768 px) gets the plain-words suggestions but no tours **(Claude's call)**.

## Anti-goals

- The tour clicks, approves, retries or starts anything for you. It only points and explains.
- Telling someone to do something their role can't do (a Member told to approve a gate).
- A tour that starts by itself or nags. It runs only when the person asks.
- Losing what exists: the queue, filters, search and per-status actions on the dashboard stay.

## Constraints

- Build on what the app uses: React, Tailwind, Radix UI, Framer Motion (`motion/react`), TanStack
  Query, MSW in tests. UI work follows the `radix-ui-design-system` skill (the user requires it).
- The per-status rules stay in **one place**: `app/src/api/workItemActions.ts` already decides
  the primary action and the role it needs (`needs: AccessAction`) from the status, and mirrors
  the server's preconditions. Suggestions and tours derive from it; they don't fork it.
- Role checks use `app/src/api/access.ts` (`canDo`, `useCan`). The server's dashboard
  `attention` list (`src/compose/workitems/dashboard.py`) already contains only Needs Attention
  items the person may act on, using `waiting_for.role`.
- Respect reduced motion (`useReducedMotion`), keyboard use and screen readers as the other
  Radix dialogs do.

## Approaches considered

1. **Our own tour, built from what the app has (chosen).** A Radix Popover for the step card,
   a Motion spotlight overlay, and target markers on the controls. Tours are short step lists
   defined beside the status rules. Matches the app's look and accessibility, no new dependency,
   and reacts to live status and role. Costs more up front (spotlight, stepping, waiting for an
   action).
2. **A tour library (driver.js, react-joyride).** Highlighting and stepping for free, faster
   start, but its own look to restyle, outside the Radix accessibility patterns, and awkward at
   "wait until the person has done this".
3. **AI-written advice at each gate** (a prompt step before the gate). Real opinions on the plan,
   but a model call per gate and workflow changes. **Rejected by the user**, also as opt-in.

The user picked 1: the tours depend on live status and role, which is simpler to get right in
our own code.

## What gets built

### 1. Suggestions from status

A pure function beside `primaryAction` (same inputs: item, optional run, the person) returns, for
each item, either nothing or a suggestion: who it is for (you, or someone else and who), a
plain-words line, a short reason, the primary action, and which tour applies.

| Situation | For | Suggestion (wording is the builder's to polish) |
|---|---|---|
| Needs attention, at a gate | `waiting_for.role` and up (Tech lead for approve) | "Review the plan and approve or reject" |
| Needs attention, questions or a brainstorm message | `waiting_for.role` and up | "It's waiting for answers to its questions, which the app can't take yet: answer them from the CLI" (no tour) **(Claude's call, see below)** |
| Needs attention, run failed | anyone who can `work` | "It failed at *step*. Check the log, then Retry" |
| Needs attention, start refused | anyone who can `work` | "It couldn't start: *reason*. Start it again" |
| Needs attention, paused waiting for nothing | anyone who can `work` | "It stopped without a reason. Open it to see what happened" (View/Abort only, as today) |
| Buggy | anyone who can `work` | "Tests failed after the retries. Look at what failed, then Relaunch" |
| Pending, manual start | anyone who can `work` | grouped: one line per project, "12 not started yet", linking to the project's Pending filter; not counted in the Advisory badge (user's choice) |
| Pending, start mode auto on capacity | nobody: waiting on others | "Queued: starts when there's capacity" **(Claude's call)** |
| Stopped, paused by a person | anyone who can `work` (the server's rule) | "Paused by *name*. Check with them before you resume" **(Claude's call, revised, see below)** |
| Stopped, aborted | not listed | finished for good; stays in the queue only **(Claude's call)** |
| Started, Completed | not listed | nothing to do |

Anyone who isn't "for" an item sees it under **Waiting on others** with who it waits on
("Needs a Tech lead to approve", "Paused by ana").

**Order** in "For you" **(Claude's call)**: gates and questions first, then failed runs and
Buggy, then refused starts, then paused, then the grouped pending lines last; within each, the longest wait first.
Each row shows how long it has waited.

### 2. Home (`/`)

- **For you** at the top: one list across all the server's projects, with the project name on
  each row, the suggestion line, the wait time, a **Show me** button (starts the tour for that
  item) and the primary action button (does it directly, as today).
- **Waiting on others** below it, collapsed by default, with a count.
- When nothing is for you: "Nothing needs you right now", and a line on what's running.
- The project cards move under the lists and get simpler **(Claude's call)**: name, one summary
  line ("2 need you · 5 running · 12 done"), spend, Open. The six-number grid goes.

### 3. Project dashboard (`/p/:repo`)

- The same two lists, filtered to the project, replace the "Needs your attention" side panel.
- The six KPI cards and the six status tabs become one row of status filters, so each count
  shows once **(Claude's call)**. The queue table, search and type filter stay.

### 4. The Advisory button and tours

- **Advisory** sits in the top bar on every screen, with a badge showing how many items are for
  you. Clicking it starts the tour for the top "For you" item; **Show me** on a row starts the
  tour for that row.
- The tour goes to the item's screen. Then it steps:
  - the screen dims except one highlighted control or panel;
  - a card beside it says what to do and one line on why, with **Next**, **Back** and **Exit**
    (Esc exits);
  - a step tied to an action (Approve, Retry, Start…) moves on when that action happens; any
    step can be skipped with Next;
  - after the last step: "Done. *N* more need you." with **Next item** (starts the next tour) or
    Close.
- Example, a gate on the plan:
  1. the title and status: "This feature (or bug) is waiting at a review gate. It won't continue until
     someone decides."
  2. the plan or changes panel: "Read what it intends to do. This is your chance to catch a
     wrong approach before any code is written."
  3. Approve and Reject: "Approve to let it build. Reject stops the run, and you can say why."
  The gate's note box is typed before either button (Reject sends at once today), so the tour
  points at the note box before the buttons: "If you'll reject, say what's wrong here first, so
  whoever restarts it knows what to change." The gate controls themselves don't change
  **(Claude's call)**.
- Buggy: the failed test step ("these tests still failed after the retries"), its log, then
  Relaunch ("starts a fresh attempt"). Failed run, refused start, pending and paused follow the
  same pattern in two or three steps each.
- Tours are data: a list of steps per situation (target, text, why, the action that completes
  it), next to the suggestion rules. Controls are marked as tour targets with a data attribute.

## Settled after the builder check

- **Questions and brainstorm messages on a work item** can't be answered in the app today: the
  project setup screen has no Clarity or Brainstorm panel, and the clarity endpoints only see the
  project's own runs (`feature_id IS NULL`). No built-in work-item workflow asks questions, so this
  only happens with custom workflows. The suggestion says so plainly and offers View, with no tour;
  building a way to answer them is a separate piece of work **(Claude's call)**. The existing
  `WaitingElsewhere` link to the project setup points at nothing and should be fixed to say the same.
- **Pending items** (the user's answer): a backlog import can create dozens at once, so they don't
  each get a row or count in the badge. Each project gets one quiet "N not started yet" line at the
  end of "For you". The badge counts everything else that's for you.
- **Paused items** follow the server's rule (anyone who can `work` may resume), so the rules stay
  in one place and no server change is needed to know who paused it (the server stores a display
  name, not an id). The suggestion names the person instead, so nobody undoes a pause unknowingly
  **(Claude's call; this replaces the "pauser and Tech leads" default told to the user)**.

## Left to the builder

- Where the lists' data comes from. The dashboard `attention` list covers Needs Attention for
  you; the other statuses and "waiting on others" can come from the work items lists per project
  (`useWorkItems` with a status filter) or from the dashboard data. Keep it app-only unless a
  small read-only server addition is clearly simpler; say so in the plan if you add one.
- The wait-time source (the run's pause or failure time, else the item's last change), and what
  to show when it isn't known.
- What a tour does when its target isn't on screen (collapsed stage, item changed status mid-tour,
  someone else acted first): skip the step or end the tour with a short note, but never point at
  nothing.
- Exact wording, the spotlight's look, animation and the card's placement, within the design
  system.
- Updating `docs/app.md` for the new home, dashboard and Advisory button, and tests in the
  existing Vitest + MSW style.
