import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "slot-cycle": {
    severity: "warning",
    text: "`{{layout}}` cannot show inside itself: {{chain}}",
  },
  "slot-kind": {
    severity: "warning",
    text: "`{{layout}}` is listed in {{paths}} and `{{path_last}}`, so a line cannot tell which to open: list it in one, or open the one you want first, as `{{directive}}`",
  },
  "slot-kind-of-menu": {
    severity: "warning",
    text: "`{{layout}}` is listed in {{paths}} and `{{path_last}}`, so a menu cannot tell which to open: list it in one, or open the one you want first, as `{{directive}}`",
  },
});
