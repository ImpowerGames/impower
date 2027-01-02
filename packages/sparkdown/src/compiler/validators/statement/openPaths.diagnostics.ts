import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "open-path": {
    severity: "warning",
    text: "`{{layout_outer}}` does not list `{{layout}}` in its slot.",
  },
  "listed-layout": {
    severity: "warning",
    text: "`{{layout}}` shows inside `{{layout_outer}}`: open it by its path, as `{{directive}}`.",
  },
  "close-of-listed-layout": {
    severity: "warning",
    text: "`{{layout}}` shows inside `{{layout_outer}}`: close `{{layout_outermost}}`.",
  },
  "close-of-listed-layout-with-other": {
    severity: "warning",
    text: "`{{layout}}` shows inside `{{layout_outer}}`: close `{{layout_outermost}}`, or open another of its layouts, as `{{directive}}`.",
  },
  "close-of-listed-layout-with-other-inside": {
    severity: "warning",
    text: "`{{layout}}` shows inside `{{layout_outer}}`: close `{{layout_outermost}}`, or open another layout in `{{layout_outer}}`, as `{{directive}}`.",
  },
});
