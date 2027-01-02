import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "initial-layout": {
    severity: "warning",
    text: "`{{layout}}` shows inside `{{layout_outer}}`: `layouts_initial` names layouts that open on their own.",
  },
});
