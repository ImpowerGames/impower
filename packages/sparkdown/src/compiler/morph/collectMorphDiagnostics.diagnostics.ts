import { defineDiagnostics } from "../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unknown-morph-parent": {
    severity: "warning",
    text: "No morph named `{{name}}` to inherit from; this morph inherits only the builtin defaults.",
  },
});
