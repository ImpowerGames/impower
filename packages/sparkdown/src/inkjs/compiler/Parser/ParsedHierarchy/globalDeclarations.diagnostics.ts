import { defineDiagnostics } from "../../../../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "global-without-value": {
    severity: "error",
    text: "Global `{{name}}` is declared without a value, so it is not initialized.",
  },
  "circular-const": {
    severity: "error",
    text: "Circular constant definition: `{{name}}` depends on itself.",
  },
});
