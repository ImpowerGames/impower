import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "slot-cycle": {
    severity: "warning",
    text: "`{{layout}}` cannot show inside itself: {{chain}}.",
  },
  "slot-kind": {
    severity: "warning",
    text: "`{{layout}}` is listed more than once, so a line cannot tell whether to open the one in {{paths}}: list it in one, or open the one you want first, as `{{directive}}`.",
  },
  "slot-kind-of-menu": {
    severity: "warning",
    text: "`{{layout}}` is listed more than once, so a menu cannot tell whether to open the one in {{paths}}: list it in one, or open the one you want first, as `{{directive}}`.",
  },
});
