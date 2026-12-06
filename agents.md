# Agent instructions

For any Compose Build UI implementation, refactor, or review, follow
[the design skill](design/SKILL.md) and [the design system](design/DESIGN.md). Check
[the application guide](docs/app.md) for current shipped capabilities and differences between
Electron desktop, web, and the responsive mobile companion.

Treat native-mobile guidance as future-facing only; no native mobile client is currently
implemented. Keep shared tokens and components grounded in `app/src/styles/` and `app/src/ui/`,
and update the relevant guide when shipped UI conventions change.
