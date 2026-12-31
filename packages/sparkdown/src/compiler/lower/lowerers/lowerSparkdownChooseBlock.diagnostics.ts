import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "label-between-options": {
    severity: "error",
    text: "Inside a block of a `choose`, a label can't stand between two options at their own level. To name the option above it, indent `label {{name}}` further than that option.",
  },
});
