import { defineDiagnostics } from "../../../../../compiler/diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "const-from-other-value": {
    severity: "error",
    text: "A const must be initialized to a constant expression; `{{name}}` is not a const.",
  },
  "const-from-invalid-const": {
    severity: "error",
    text: "A const must be initialized to a constant expression; `{{name}}` is not a valid const.",
  },
});
