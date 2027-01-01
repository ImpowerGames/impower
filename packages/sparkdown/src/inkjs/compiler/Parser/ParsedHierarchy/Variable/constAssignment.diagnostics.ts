import { defineDiagnostics } from "../../../../../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "reassigned-const": {
    severity: "error",
    text: "Cannot re-assign the const `{{name}}`.",
  },
});
