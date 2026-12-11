---
name: compose-build-design
description: Use when implementing, refactoring, or reviewing Compose Build UI for desktop, web, the responsive mobile companion, or future native mobile.
---

# Compose Build design skill

Follow [DESIGN.md](DESIGN.md) for shared visual and interaction rules. Use
[the application guide](../docs/app.md) to verify shipped capabilities and platform behavior.
Current UI tokens live in `app/src/styles/`; shared components live in `app/src/ui/`.

## When to use

Use this skill for UI implementation, design-system changes, responsive behavior, accessibility
and interaction patterns, visual reviews, and component work. Skip it for backend-only changes
that do not affect a user-facing surface.

## Source of truth

- `design/DESIGN.md` defines shared appearance, interaction conventions, and client adaptation.
- `design/patterns/grill.md` holds the Intention Foundation and agent-conversation rules.
- `docs/app.md` describes current product surfaces and what each client supports.
- `app/src/styles/tokens.css` and `app/src/styles/globals.css` define implemented tokens and
  their Tailwind v4 mappings.
- `app/src/ui/` defines the shared Radix-based components and their implemented states.
- Native-mobile guidance in `DESIGN.md` is proposed only. Do not describe it as an existing
  client or implement a native surface unless the task explicitly asks for one.

## Workflow

1. Identify the target surface: Electron desktop, browser, responsive mobile companion, or
   explicitly requested native mobile.
2. Read the corresponding section of `DESIGN.md` and the relevant platform description in
   `docs/app.md`.
3. Reuse an existing token and shared component before proposing a new value or pattern.
4. Preserve semantic behavior across platforms: labels, keyboard access, focus, status meaning,
   loading and error feedback, and touch reachability.
5. If the task changes shipped behavior or a shared convention, update the directly related
   product or design documentation.

## Review checklist

- [ ] Colors, typography, radii, and motion use existing tokens and named scales.
- [ ] Shared controls use `@/ui`; variants and state treatments follow existing components.
- [ ] Primary, secondary, and destructive actions are ranked and colored by their role.
- [ ] Control borders use `--control-edge`; informational text is `xs` or larger; focus is ink, not red.
- [ ] Keyboard focus, accessible names, form descriptions, and error announcements are present.
- [ ] Touch controls remain reachable; no action depends on hover alone.
- [ ] Loading, disabled, empty, and error states are explicit and not success-shaped fallbacks.
- [ ] Responsive behavior matches the web mobile companion; no unsupported mobile authoring
      surfaces are implied.
- [ ] Native-specific recommendations are clearly marked as future-facing unless a native
      client has been implemented.
- [ ] Any changed platform claim matches `docs/app.md` and the application code.
