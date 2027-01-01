import { defineDiagnostics } from "../../../../../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "label-with-arguments": {
    severity: "error",
    text: "`{{label}}` is a label, which takes no arguments: go to it with `-> {{label}}`.",
  },
});
