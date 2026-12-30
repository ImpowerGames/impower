import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "morph-clause-not-speech": {
    severity: "error",
    text: "`{{name}}` is not a speech morph: a `morph` clause picks only among morphs with `trigger = \"speech\"`.",
  },
  "morph-clause-unplayed": {
    severity: "warning",
    text: "`{{name}}` plays on no image in this directive: it does not fit them, or its `when` or `unless` keeps it off their looks.",
  },
});
