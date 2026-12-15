# Custom workbench probes

All commands run from the worktree root unless stated otherwise.

## Gotchas

This list holds only what the driver cannot absorb, because it belongs to a script of your own rather than to a driver command. Anything a mechanism can take is a refusal, a report field or a repair the driver makes, and the driver's own messages carry the fix for the failure they name.

- Monaco draws every space in a `.view-line` as U+00A0, so `textContent.includes("show backdrop")` never matches the source's spaces. The driver normalizes both sides; a probe of your own has to as well.
- Headless, moving the pointer over a word does not open the hover reliably. Use Ctrl+K Ctrl+I, the Show Hover command. Quick Open (Ctrl+P) can return no results on a served folder even when the file exists. The driver opens files through the Explorer, scrolling when the requested top-level row is outside the rendered list.

---
