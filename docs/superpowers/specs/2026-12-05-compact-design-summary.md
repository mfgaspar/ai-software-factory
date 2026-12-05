# Compact design summary

- **Intent:** Reduce the height of the Design summary card on the Brainstorm panel while keeping its approval details and item counts easy to scan.
- **Selected approach:** Keep the title, approval badge, and revision together in the header. Combine the approver label and six count chips into one wrapping row beneath it, and tighten the card/chip spacing.
- **Alternatives considered:** (1) Combine approver and count chips in one wrapping row, retaining clear content grouping; (2) keep all rows separate and only reduce spacing, which saves less height. The user selected the first approach after reviewing the visual mockup.
- **Constraints/non-goals:** Preserve approval/revision content, item labels and accessible names, responsive wrapping, and current design-summary behavior. Do not remove information or change summary state logic.
- **Validation:** Extend the existing Brainstorm panel test to confirm approver and all count items remain visible; run the focused `ProjectNewScreen` tests.
